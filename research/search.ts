// Research only: searches the dislocation family for the chance of a paid place, on the design windows only, then
// measures the chosen few and entry 3's rule on the untouched test windows with block-bootstrap intervals.
// Fields and windows come from research/field2.ts (research/data/fields.json).
// Usage: node research/search.ts design            grid search on the design set
//        node research/search.ts test '<json>' ...  test-set report for the given configs (first one = reference)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, type Bot, type Win } from './field.ts';
import { windowSets } from './field2.ts';
import { Strategy } from '../strategy.ts';
import { runWindow } from './ledger.ts';

const here = dirname(fileURLToPath(import.meta.url));

export interface Cfg {
  th: number; // signal threshold, standard deviations
  hold: number; // bars a bet is held
  pct: number; // size of a bet
  stack: boolean; // bet in every signalling asset at once (pct / 3 each, at least 20)
  run: number; // 0: sell at the end of the hold; >0: let a bet in profit run, trailing this fraction
  trend: number; // 0: off; >0: also hold the asset whose EMA16/96 trend z exceeds this, with what BTC is left
  vol: number; // 0: off; >0: bet only when the asset's short volatility exceeds its long one by this ratio
  fbPct: number; // fallback trade size
  fbHold: number; // fallback hold, bars
}
export const ENTRY3: Cfg = { th: 3, hold: 4, pct: 100, stack: false, run: 0, trend: 0, vol: 0, fbPct: 20, fbHold: 1 };

/** The family as a float-engine bot; each asset's signal uses only the assets already seen in its step. */
export function bot(c: Cfg): Bot {
  return (w, k, ctx) => {
    const m = ctx.mem;
    if (k === 0) {
      m.v = [0, 0, 0];
      m.vs = [0, 0, 0];
      m.f = [0, 0, 0];
      m.s = [0, 0, 0];
      m.pos = [null, null, null]; // {until, entry, peak, trend}
      m.cool = -1;
      m.traded = false;
    }
    const z = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const lp = Math.log(w.c[a]![k]!);
      if (k === 0) {
        m.f[a] = lp;
        m.s[a] = lp;
        continue;
      }
      const r = Math.log(w.c[a]![k]! / w.c[a]![k - 1]!);
      z[a] = k > 16 && m.v[a] > 0 ? r / Math.sqrt(m.v[a]) : 0;
      m.v[a] += (r * r - m.v[a]) / Math.min(k, 96);
      m.vs[a] += (r * r - m.vs[a]) / Math.min(k, 8);
      m.f[a] += (lp - m.f[a]) * (2 / 17);
      m.s[a] += (lp - m.s[a]) * (2 / 97);
    }
    const anyOpen = () => m.pos.some((p: unknown) => p !== null);
    for (let a = 0; a < 3; a++) {
      const px = w.c[a]![k]!;
      const p = m.pos[a];
      if (p !== null) {
        // a position bought at the step after it was decided: track its exit
        p.peak = Math.max(p.peak, px);
        let exit = false;
        if (p.trend) exit = (m.f[a] - m.s[a]) / (Math.sqrt(m.v[a]) * Math.sqrt(96) || 1) < 0;
        else if (k >= p.until) {
          if (c.run > 0 && px > p.entry * 1.006) exit = px < p.peak * (1 - c.run) || k >= p.until + 48;
          else exit = true;
        }
        if (exit) {
          ctx.orders.push(a, -1, 100);
          m.pos[a] = null;
          m.cool = k + 1;
        }
        continue;
      }
      if (k <= m.cool || k > 284) continue;
      const seen = z.slice(0, a + 1);
      const common = seen.reduce((s, x) => s + x, 0) / seen.length;
      const signal = -(z[a]! + common) / 2;
      const volOk = c.vol === 0 || (m.vs[a] > 0 && m.vs[a] > c.vol * m.v[a]);
      const free = c.stack ? true : !anyOpen();
      if (k > 16 && free && signal >= c.th && volOk) {
        ctx.orders.push(a, 1, c.stack ? Math.max(20, Math.floor(c.pct / 3)) : c.pct);
        m.pos[a] = { until: k + c.hold, entry: w.o[a]![k + 1] ?? px, peak: px, trend: false };
        m.traded = true;
        continue;
      }
      if (c.trend > 0 && k > 48 && !anyOpen()) {
        const tz = (m.f[a] - m.s[a]) / (Math.sqrt(m.v[a]) * Math.sqrt(96) || 1);
        if (tz > c.trend) {
          ctx.orders.push(a, 1, c.pct);
          m.pos[a] = { until: 1e9, entry: px, peak: px, trend: true };
          m.traded = true;
          continue;
        }
      }
      if (!m.traded && k >= 280 && !anyOpen()) {
        ctx.orders.push(a, 1, c.fbPct);
        m.pos[a] = { until: k + c.fbHold, entry: px, peak: px, trend: false };
        m.traded = true;
      }
    }
  };
}

type FieldStats = Record<string, { design: number[][]; test: number[][] }>;
export function load() {
  const f = JSON.parse(readFileSync(join(here, 'data', 'fields.json'), 'utf8')) as { fields: FieldStats };
  const sets = windowSets();
  return { fields: f.fields, sets };
}

/** Per window: 1 when the candidate beats the field's best (top 3 of 6000), and its margin over the 10th best. */
export function outcomes(scores: number[], field: number[][]) {
  return scores.map((s, i) => ({ top: s > field[i]![0]! ? 1 : 0, top10: s > field[i]![1]! ? 1 : 0 }));
}

/** Block bootstrap (blocks of 6 consecutive 12-hour-stride windows = 3 days) of a per-window statistic's mean. */
export function interval(xs: number[], seed = 1, B = 4000): [number, number] {
  const blocks: number[][] = [];
  for (let i = 0; i < xs.length; i += 6) blocks.push(xs.slice(i, i + 6));
  let x = seed;
  const r = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const means: number[] = [];
  for (let b = 0; b < B; b++) {
    let s = 0, n = 0;
    for (let j = 0; j < blocks.length; j++) {
      const blk = blocks[Math.floor(r() * blocks.length)]!;
      for (const v of blk) {
        s += v;
        n += 1;
      }
    }
    means.push(s / n);
  }
  means.sort((a, b) => a - b);
  return [means[Math.floor(0.025 * B)]!, means[Math.floor(0.975 * B)]!];
}

const pctf = (x: number) => `${(x * 100).toFixed(2)}%`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2];
  const { fields, sets } = load();
  const FIELDS = Object.keys(fields);
  if (mode === 'design') {
    const grid: Cfg[] = [];
    for (const th of [2.5, 3, 3.5, 4])
      for (const hold of [1, 2, 4, 8, 16])
        for (const pct of [50, 100])
          for (const stack of [false, true])
            for (const runW of [0, 0.01])
              for (const trend of [0, 1])
                for (const vol of [0, 1.5]) grid.push({ th, hold, pct, stack, run: runW, trend, vol, fbPct: 23, fbHold: 2 });
    grid.push(ENTRY3);
    const rows = grid.map((c) => {
      const scores = sets.design.map(({ w }) => run(w as Win, bot(c)));
      const per = FIELDS.map((f) => outcomes(scores, fields[f]!.design));
      const top = per.map((o) => o.reduce((s, x) => s + x.top, 0) / o.length);
      const top10 = per.map((o) => o.reduce((s, x) => s + x.top10, 0) / o.length);
      return { c, top, top10, avg: top.reduce((a, b) => a + b, 0) / top.length, min: Math.min(...top), avg10: top10.reduce((a, b) => a + b, 0) / top10.length, mean: scores.reduce((a, b) => a + b, 0) / scores.length };
    });
    // rank by the evidence-matched field first (index 0), then the worst field, then the near-miss proxy
    const sortKey = process.env.SORT ?? 'matched';
    rows.sort((a, b) =>
      sortKey === 'min' ? b.min - a.min || b.top[0]! - a.top[0]! : sortKey === 'avg' ? b.avg - a.avg || b.avg10 - a.avg10 : b.top[0]! - a.top[0]! || b.min - a.min || b.avg10 - a.avg10,
    );
    console.log(`design windows ${sets.design.length}; fields ${FIELDS.join(', ')}; ${grid.length} configs`);
    const show = (r: (typeof rows)[number]) =>
      console.log(`${JSON.stringify(r.c)}\n   P(top3) avg ${pctf(r.avg)} [${r.top.map(pctf).join(' ')}] min ${pctf(r.min)} | P(beat 10th) avg ${pctf(r.avg10)} | mean score ${r.mean.toFixed(4)}`);
    rows.slice(0, 12).forEach(show);
    console.log('reference (entry 3 rule):');
    show(rows.find((r) => r.c === ENTRY3)!);
  } else if (mode === 'exact') {
    // candidates as the real strategy.ts on the exact integer ledger (the server's rules, research/proof.ts), every
    // test window; the field's bests stay the float engine's. Each arg is a Strategy params object; the first is the
    // reference for the paired differences.
    const cfgs = process.argv.slice(3).map((x) => JSON.parse(x) as Record<string, unknown>);
    const res = cfgs.map((params) =>
      sets.test.map(({ steps }) => {
        const st = new Strategy({ replay: false, ...params });
        const r = runWindow(steps, (l) => st.decide(l));
        return { score: r.trades > 0 ? Number(r.score) / 1e12 : -1, rejected: r.rejected };
      }),
    );
    console.log(`test windows ${sets.test.length}, candidates on the exact ledger`);
    cfgs.forEach((c, i) => {
      const rej = res[i]!.filter((x) => x.rejected > 0).length;
      const mean = res[i]!.reduce((a, x) => a + x.score, 0) / res[i]!.length;
      console.log(`  ${JSON.stringify(c)}: windows with a rejected order ${rej} (${pctf(rej / res[i]!.length)}), mean score ${mean.toFixed(4)}`);
    });
    for (const f of FIELDS) {
      console.log(`field ${f}:`);
      const ref = outcomes(res[0]!.map((x) => x.score), fields[f]!.test).map((o) => o.top);
      cfgs.forEach((c, i) => {
        const top = outcomes(res[i]!.map((x) => x.score), fields[f]!.test).map((o) => o.top);
        const p = top.reduce((a, b) => a + b, 0) / top.length;
        const [lo, hi] = interval(top);
        const diff = top.map((v, j) => v - ref[j]!);
        const [dlo, dhi] = interval(diff, 7);
        console.log(`  ${JSON.stringify(c).padEnd(110)} P(top3) ${pctf(p)} [${pctf(lo)}, ${pctf(hi)}]${i === 0 ? '' : `  diff ${pctf(diff.reduce((a, b) => a + b, 0) / diff.length)} [${pctf(dlo)}, ${pctf(dhi)}]`}`);
      });
    }
  } else if (mode === 'verify') {
    // the real strategy.ts against its float prototype on the test windows: decisions (through the float engine)
    // and, on a sample, the exact integer ledger
    const c = JSON.parse(process.argv[3]!) as Cfg;
    const params = JSON.parse(process.argv[4]!) as Record<string, unknown>;
    const names = ['ETH', 'SOL', 'RAY'];
    const real = (): Bot => (w, k, ctx) => {
      const s2: Strategy = (ctx.mem.s ??= new Strategy({ replay: false, ...params }));
      for (let a = 0; a < 3; a++) {
        const line = `{"asset":"${names[a]}","t":${1_900_000_000_000 + k * 900_000},"open":"${Math.round(w.o[a]![k]! * 1e12)}","high":"0","low":"0","close":"${Math.round(w.c[a]![k]! * 1e12)}","volume":"0"}`;
        const d = JSON.parse(s2.decide(line));
        if (d.action !== 'hold') ctx.orders.push(a, d.action === 'buy' ? 1 : -1, d.pct);
      }
    };
    const proto = sets.test.map(({ w }) => run(w as Win, bot(c)));
    const mine = sets.test.map(({ w }) => run(w as Win, real()));
    const diffs = proto.map((p, i) => Math.abs(p - mine[i]!));
    console.log(`decisions: ${diffs.filter((d) => d < 1e-9).length}/${diffs.length} windows score identically; max |diff| ${Math.max(...diffs).toExponential(2)}`);
    for (const f of FIELDS) {
      const a = outcomes(proto, fields[f]!.test).reduce((s3, o) => s3 + o.top, 0) / proto.length;
      const b = outcomes(mine, fields[f]!.test).reduce((s3, o) => s3 + o.top, 0) / mine.length;
      console.log(`  ${f.padEnd(9)} P(top3) prototype ${pctf(a)}  strategy.ts ${pctf(b)}`);
    }
    let worst = 0;
    const sample = sets.test.filter((_, i) => i % 24 === 0);
    for (const { w, steps } of sample) {
      const s2 = new Strategy({ replay: false, ...params });
      const ex = runWindow(steps, (l) => s2.decide(l));
      const fl = run(w as Win, real());
      worst = Math.max(worst, Math.abs(Number(ex.score) / 1e12 - fl));
    }
    console.log(`exact ledger vs float engine, ${sample.length} windows: max |score diff| ${worst.toExponential(2)} BTC`);
  } else {
    const cfgs = process.argv.slice(3).map((s) => JSON.parse(s) as Cfg);
    const per = cfgs.map((c) => sets.test.map(({ w }) => run(w as Win, bot(c))));
    console.log(`test windows ${sets.test.length} (12-hour stride; 95% block-bootstrap intervals, 3-day blocks)`);
    for (const f of FIELDS) {
      console.log(`field ${f}:`);
      const ref = outcomes(per[0]!, fields[f]!.test).map((o) => o.top);
      cfgs.forEach((c, i) => {
        const o = outcomes(per[i]!, fields[f]!.test);
        const top = o.map((x) => x.top);
        const p = top.reduce((a, b) => a + b, 0) / top.length;
        const [lo, hi] = interval(top);
        const diff = top.map((v, j) => v - ref[j]!);
        const [dlo, dhi] = interval(diff, 7);
        const t10 = o.reduce((a, x) => a + x.top10, 0) / o.length;
        console.log(`  ${JSON.stringify(c)}\n     P(top3) ${pctf(p)} [${pctf(lo)}, ${pctf(hi)}]  vs ref ${i === 0 ? '-' : `${pctf(diff.reduce((a, b) => a + b, 0) / diff.length)} [${pctf(dlo)}, ${pctf(dhi)}]`}  P(beat 10th) ${pctf(t10)}  mean ${(per[i]!.reduce((a, b) => a + b, 0) / per[i]!.length).toFixed(4)}`);
      });
    }
  }
}
