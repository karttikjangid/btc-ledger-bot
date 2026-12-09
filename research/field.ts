// Research only: the chance of a paid place (top 3 of ~6000 entrants) on one hidden 3-day window, estimated over
// many historical windows against a modelled field. A fast float ledger (same rules as research/ledger.ts, without
// integer flooring) runs every bot; the field is a random mix of strategy families whose practice-window score
// distribution is calibrated to the real dev board's (non-replay entries: p10 0.998, median 1.036, p90 1.066).
//
// Usage: node research/field.ts <kit dir> [fieldSize=2000] [stride=192]
import { history, practice, windows } from './data.ts';
import { pseudoDex } from './pseudodex.ts';
import type { Step } from './ledger.ts';

const NA = 3;
export interface Win {
  n: number;
  o: Float64Array[]; // per asset, per step (BTC-quoted, float)
  c: Float64Array[];
}

export function toWin(steps: Step[]): Win {
  const n = steps.length;
  const o = [0, 1, 2].map(() => new Float64Array(n));
  const c = [0, 1, 2].map(() => new Float64Array(n));
  const names = ['ETH', 'SOL', 'RAY'];
  steps.forEach((s, k) => {
    for (const l of s) {
      const a = names.indexOf(l.asset);
      o[a]![k] = Number(l.o) / 1e12;
      c[a]![k] = Number(l.c) / 1e12;
    }
    for (let a = 0; a < NA; a++) if (c[a]![k] === 0) {
      o[a]![k] = c[a]![k - 1] ?? 1;
      c[a]![k] = c[a]![k - 1] ?? 1;
    }
  });
  return { n, o, c };
}

/** A bot sees step k's closes (and every earlier one) and returns orders for that step: [asset, side(+1 buy/-1 sell), pct]. */
export type Bot = (w: Win, k: number, ctx: Ctx) => void;
export interface Ctx {
  q: Float64Array; // quantities held
  btc: number;
  equity: number;
  orders: number[]; // flat triples a, side, pct
  mem: Record<string, any>;
}

/** The last run's details (trades filled, final BTC, 1 - worst drawdown), set by run(). */
export const lastRun = { trades: 0, final: 1, keep: 1 };

/** Runs one bot on one window: returns its score, or -1 when it never traded. */
export function run(w: Win, bot: Bot): number {
  const ctx: Ctx = { q: new Float64Array(NA), btc: 1, equity: 1, orders: [], mem: {} };
  let pending: number[] = [];
  let trades = 0;
  let peak = 1;
  let keep = 1;
  const last = w.n - 1;
  for (let k = 0; k < w.n; k++) {
    // fills at this step's opens, in order
    for (let i = 0; i < pending.length; i += 3) {
      const a = pending[i]!, side = pending[i + 1]!, amt = pending[i + 2]!;
      const op = w.o[a]![k]!;
      if (side > 0) {
        ctx.btc -= amt;
        ctx.q[a]! += (amt * 0.997) / op;
      } else {
        ctx.btc += amt * op * 0.997;
        ctx.q[a]! -= amt;
      }
      trades += 1;
    }
    pending = [];
    let e = ctx.btc;
    for (let a = 0; a < NA; a++) e += ctx.q[a]! * w.c[a]![k]!;
    ctx.equity = e;
    if (k < last) {
      ctx.orders.length = 0;
      bot(w, k, ctx);
      let waitingBuy = 0;
      for (let i = 0; i < ctx.orders.length; i += 3) {
        const a = ctx.orders[i]!, side = ctx.orders[i + 1]!, pct = ctx.orders[i + 2]!;
        const want = (e * pct) / 100;
        if (side > 0) {
          if (want > ctx.btc - waitingBuy + 1e-12) continue;
          waitingBuy += want;
          pending.push(a, 1, want);
        } else {
          let selling = 0;
          for (let j = 0; j < pending.length; j += 3) if (pending[j] === a && pending[j + 1]! < 0) selling += pending[j + 2]!;
          const left = ctx.q[a]! - selling;
          if (left <= 1e-15) continue;
          const qty = want / w.c[a]![k]!;
          pending.push(a, -1, qty >= left ? left : qty);
        }
      }
    }
    if (e > peak) peak = e;
    if (e / peak < keep) keep = e / peak;
  }
  let F = ctx.btc;
  for (let a = 0; a < NA; a++) F += ctx.q[a]! * w.c[a]![last]! * 0.997;
  if (F > peak) peak = F;
  if (F / peak < keep) keep = F / peak;
  lastRun.trades = trades;
  lastRun.final = F;
  lastRun.keep = keep;
  return trades > 0 ? F * keep : -1;
}

// ---- strategy families (each a factory taking a random source, so the field is a spread of distinct bots) ----
type R = () => number;
const pick = <T,>(r: R, xs: T[]) => xs[Math.floor(r() * xs.length)]!;
const held = (ctx: Ctx, w: Win, k: number, a: number) => ctx.q[a]! * w.c[a]![k]! > ctx.equity * 0.02;

/** EMA spread of log close per asset, in units of the asset's per-bar volatility, kept in ctx.mem. */
function trendZ(w: Win, k: number, ctx: Ctx, fast: number, slow: number): number[] {
  const m = (ctx.mem.tz ??= { f: [0, 0, 0], s: [0, 0, 0], v: [0, 0, 0] });
  const out = [0, 0, 0];
  for (let a = 0; a < NA; a++) {
    const lp = Math.log(w.c[a]![k]!);
    if (k === 0) {
      m.f[a] = lp;
      m.s[a] = lp;
      continue;
    }
    const r = lp - Math.log(w.c[a]![k - 1]!);
    m.v[a] += (r * r - m.v[a]) / Math.min(k, 96);
    m.f[a] += (lp - m.f[a]) * (2 / (fast + 1));
    m.s[a] += (lp - m.s[a]) * (2 / (slow + 1));
    out[a] = m.v[a] > 0 ? (m.f[a] - m.s[a]) / (Math.sqrt(m.v[a]) * Math.sqrt(slow)) : 0;
  }
  return out;
}

export const families: Record<string, (r: R) => Bot> = {
  // one or two small trades, then BTC
  nearHold: (r) => {
    const a = Math.floor(r() * 3), at = Math.floor(r() * 280), hold = 1 + Math.floor(r() * 48), pct = pick(r, [20, 20, 25, 30]);
    return (w, k, ctx) => {
      if (k === at) ctx.orders.push(a, 1, pct);
      if (k === at + hold) ctx.orders.push(a, -1, 100);
    };
  },
  // buy and hold one asset or the basket from an early step, optional stop
  buyHold: (r) => {
    const basket = r() < 0.5, a = Math.floor(r() * 3), at = Math.floor(r() * 12), size = pick(r, [33, 50, 80, 100]);
    const stop = r() < 0.5 ? 0.02 + r() * 0.08 : 1;
    return (w, k, ctx) => {
      const m = ctx.mem;
      m.pk = Math.max(m.pk ?? 1, ctx.equity);
      if (k === at) {
        if (basket) for (let b = 0; b < 3; b++) ctx.orders.push(b, 1, Math.max(20, Math.floor(size / 3)));
        else ctx.orders.push(a, 1, size);
      }
      if (k > at && !m.out && ctx.equity < m.pk * (1 - stop)) {
        m.out = true;
        for (let b = 0; b < 3; b++) ctx.orders.push(b, -1, 100);
      }
    };
  },
  // per-asset EMA trend following, a slice of holdings per asset
  trend: (r) => {
    const fast = 4 + Math.floor(r() * 24), slow = fast * (2 + Math.floor(r() * 6)), th = r() * 1.2, size = pick(r, [25, 33, 33, 50]);
    return (w, k, ctx) => {
      const z = trendZ(w, k, ctx, fast, slow);
      if (k < Math.min(slow, 48)) return;
      for (let a = 0; a < 3; a++) {
        const h = held(ctx, w, k, a);
        if (!h && z[a]! > th) ctx.orders.push(a, 1, size);
        else if (h && z[a]! < 0) ctx.orders.push(a, -1, 100);
      }
    };
  },
  // all-in rotation into the strongest asset, BTC when none is strong
  rotation: (r) => {
    const fast = 4 + Math.floor(r() * 24), slow = fast * (2 + Math.floor(r() * 6)), th = r() * 1.0, margin = r() * 0.8, size = pick(r, [50, 80, 100]);
    return (w, k, ctx) => {
      const z = trendZ(w, k, ctx, fast, slow);
      if (k < Math.min(slow, 48)) return;
      const m = ctx.mem;
      let best = 0;
      for (let a = 1; a < 3; a++) if (z[a]! > z[best]!) best = a;
      const cur = m.cur ?? -1;
      if (m.wait) {
        m.wait = false;
        return;
      }
      if (cur >= 0 && (z[cur]! < 0 || (best !== cur && z[best]! > z[cur]! + margin))) {
        ctx.orders.push(cur, -1, 100);
        m.cur = -1;
        m.wait = true;
      } else if (cur < 0 && z[best]! > th) {
        ctx.orders.push(best, 1, size);
        m.cur = best;
      }
    };
  },
  // breakout of the N-bar high, trailing stop
  breakout: (r) => {
    const N = 8 + Math.floor(r() * 88), trail = 0.01 + r() * 0.05, size = pick(r, [33, 50, 100]);
    return (w, k, ctx) => {
      const m = ctx.mem;
      m.cur ??= -1;
      if (m.cur >= 0) {
        const p = w.c[m.cur]![k]!;
        m.hi = Math.max(m.hi, p);
        if (p < m.hi * (1 - trail)) {
          ctx.orders.push(m.cur, -1, 100);
          m.cur = -1;
        }
        return;
      }
      if (k < N) return;
      for (let a = 0; a < 3; a++) {
        let hi = 0;
        for (let j = k - N; j < k; j++) hi = Math.max(hi, w.c[a]![j]!);
        if (w.c[a]![k]! > hi) {
          ctx.orders.push(a, 1, size);
          m.cur = a;
          m.hi = w.c[a]![k]!;
          return;
        }
      }
    };
  },
  // buy sharp drops, sell after a few bars
  meanRev: (r) => {
    const kz = 1.5 + r() * 2, hold = 1 + Math.floor(r() * 12), size = pick(r, [20, 33, 50, 100]);
    return (w, k, ctx) => {
      const m = ctx.mem;
      m.v ??= [0, 0, 0];
      if (m.cur >= 0 && k >= m.until) {
        ctx.orders.push(m.cur, -1, 100);
        m.cur = -1;
      }
      for (let a = 0; a < 3; a++) {
        if (k === 0) continue;
        const r1 = Math.log(w.c[a]![k]! / w.c[a]![k - 1]!);
        const sd = Math.sqrt(m.v[a]);
        if (!(m.cur >= 0) && k > 16 && sd > 0 && r1 < -kz * sd) {
          ctx.orders.push(a, 1, size);
          m.cur = a;
          m.until = k + hold;
        }
        m.v[a] += (r1 * r1 - m.v[a]) / Math.min(k, 96);
      }
    };
  },
};

export function makeField(size: number, mix: Record<string, number>, seed = 99): Bot[] {
  let x = seed;
  const r: R = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const names = Object.keys(mix);
  const total = names.reduce((s, n) => s + mix[n]!, 0);
  const out: Bot[] = [];
  for (const n of names) {
    const count = Math.round((size * mix[n]!) / total);
    for (let i = 0; i < count; i++) out.push(families[n]!(r));
  }
  return out;
}

export const MIX = { nearHold: 0.06, buyHold: 0.34, trend: 0.3, rotation: 0.14, breakout: 0.1, meanRev: 0.06 };

if (import.meta.url === `file://${process.argv[1]}`) {
  const kit = process.argv[2]!;
  const size = Number(process.argv[3] ?? 2000);
  const field = makeField(size, MIX);
  const pw = toWin(practice(kit));
  const ps = field.map((b) => run(pw, b)).filter((s) => s > 0).sort((a, b) => a - b);
  const q = (xs: number[], p: number) => xs[Math.floor(p * (xs.length - 1))]!.toFixed(4);
  console.log(`modelled field on the practice window: p5 ${q(ps, 0.05)} p10 ${q(ps, 0.1)} p25 ${q(ps, 0.25)} p50 ${q(ps, 0.5)} p75 ${q(ps, 0.75)} p90 ${q(ps, 0.9)} p99 ${q(ps, 0.99)} max ${q(ps, 1)}`);
  console.log('real board (non-replay):        p5 0.9862 p10 0.9979 p25 1.0162 p50 1.0359 p75 1.0532 p90 1.0657 p99 1.1351');
  void history;
  void windows;
  void pseudoDex;
}
