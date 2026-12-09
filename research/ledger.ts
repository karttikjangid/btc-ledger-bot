// Research only: my own port of the btc-ledger/v1 market rules from RULES.txt, exact integers throughout, so a bot can
// be scored on any window offline. It follows the rules text: fills at the next candle's open, 0.3% fee, buys spend
// floor(E*pct/100), sells sell that much at the latest close (or the whole position), the end sale at the latest close,
// score = floor(F * e_w / peak_w).

export const ONE = 10n ** 12n;
const FEE_KEEP = 9970n;
const BPS = 10000n;

export interface Line {
  asset: string;
  t: number;
  o: bigint;
  h: bigint;
  l: bigint;
  c: bigint;
}

export type Step = Line[];

export interface Result {
  final: bigint;
  score: bigint;
  /** 1 - D as the exact fraction keepNum / keepDen (the harness's keep_num / keep_den). */
  keepNum: bigint;
  keepDen: bigint;
  ddPpm: number;
  trades: number;
  rejected: number;
  fees: bigint;
  perAsset: Map<string, { trades: number; fees: bigint }>;
  /** One decision token per line, as the harness records them: h, b<pct>, s<pct>, x (not well formed). */
  tokens: string[];
  curve: bigint[];
}

interface Order {
  asset: string;
  side: 'buy' | 'sell';
  amount: bigint;
}

const valueOf = (q: bigint, p: bigint): bigint => (q * p) / ONE;
const afterFee = (x: bigint): bigint => (x * FEE_KEEP) / BPS;
const UNIVERSE = ['ETH', 'SOL', 'RAY'];

/** The harness's parseDecision: hold with no other key, or buy/sell with exactly action and pct (a whole 20..100). */
export function parseDecision(line: string): { action: 'hold' } | { action: 'buy' | 'sell'; pct: number } | null {
  let x: unknown;
  try {
    x = JSON.parse(line);
  } catch {
    return null;
  }
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (o.action === 'hold') return keys === 'action' ? { action: 'hold' } : null;
  if (o.action !== 'buy' && o.action !== 'sell') return null;
  if (keys !== 'action,pct') return null;
  const pct = o.pct;
  if (typeof pct !== 'number' || !Number.isInteger(pct) || pct < 20 || pct > 100) return null;
  return { action: o.action, pct };
}

/** The exact line the harness writes for a candle (volume is always 0). */
export const lineOf = (l: Line): string => `{"asset":"${l.asset}","t":${l.t},"open":"${l.o}","high":"${l.h}","low":"${l.l}","close":"${l.c}","volume":"0"}`;

/** Runs `decide` over `steps` and scores it. decide gets the line exactly as the harness would write it. */
export function runWindow(steps: Step[], decide: (line: string) => string): Result {
  let btc = ONE;
  const qty = new Map<string, bigint>(UNIVERSE.map((a) => [a, 0n]));
  const latest = new Map<string, bigint>();
  const perAsset = new Map(UNIVERSE.map((a) => [a, { trades: 0, fees: 0n }]));
  let pending: Order[] = [];
  let trades = 0;
  let rejected = 0;
  let fees = 0n;
  const tokens: string[] = [];
  const curve: bigint[] = [ONE];
  const equity = (): bigint => {
    let e = btc;
    for (const [a, q] of qty) if (q > 0n) e += valueOf(q, latest.get(a)!);
    return e;
  };
  const last = steps.length - 1;
  steps.forEach((step, k) => {
    // every order of the previous step fills at this step's opens, in the order decided
    const opens = new Map(step.map((l) => [l.asset, l.o]));
    for (const p of pending) {
      const open = opens.get(p.asset);
      if (open === undefined) {
        rejected += 1; // no_candle
        continue;
      }
      const row = perAsset.get(p.asset)!;
      if (p.side === 'buy') {
        const q = (afterFee(p.amount) * ONE) / open;
        if (q === 0n) {
          rejected += 1; // zero_qty
          continue;
        }
        btc -= p.amount;
        qty.set(p.asset, qty.get(p.asset)! + q);
        fees += p.amount - afterFee(p.amount);
        row.fees += p.amount - afterFee(p.amount);
      } else {
        const gross = valueOf(p.amount, open);
        btc += afterFee(gross);
        qty.set(p.asset, qty.get(p.asset)! - p.amount);
        fees += gross - afterFee(gross);
        row.fees += gross - afterFee(gross);
      }
      row.trades += 1;
      trades += 1;
    }
    pending = [];
    for (const l of step) {
      latest.set(l.asset, l.c);
      const d = parseDecision(decide(lineOf(l)));
      if (d === null) {
        tokens.push('x');
        rejected += 1; // malformed
        continue;
      }
      if (d.action === 'hold') {
        tokens.push('h');
        continue;
      }
      tokens.push(`${d.action === 'buy' ? 'b' : 's'}${d.pct}`);
      if (k === last) {
        rejected += 1; // after_end
        continue;
      }
      const want = (equity() * BigInt(d.pct)) / 100n;
      if (d.action === 'buy') {
        const waiting = pending.reduce((s, p) => (p.side === 'buy' ? s + p.amount : s), 0n);
        if (want > btc - waiting) {
          rejected += 1; // insufficient_btc
          continue;
        }
        pending.push({ asset: l.asset, side: 'buy', amount: want });
      } else {
        const selling = pending.reduce((s, p) => (p.side === 'sell' && p.asset === l.asset ? s + p.amount : s), 0n);
        const left = qty.get(l.asset)! - selling;
        if (left <= 0n) {
          rejected += 1; // no_position
          continue;
        }
        const q = (want * ONE) / l.c;
        if (q === 0n) {
          rejected += 1; // zero_qty
          continue;
        }
        pending.push({ asset: l.asset, side: 'sell', amount: q >= left ? left : q });
      }
    }
    curve.push(equity());
  });
  rejected += pending.length; // after_end (never: an order on the last step is refused above)
  for (const a of UNIVERSE) {
    const q = qty.get(a)!;
    if (q === 0n) continue;
    const gross = valueOf(q, latest.get(a)!);
    btc += afterFee(gross);
    fees += gross - afterFee(gross);
    perAsset.get(a)!.fees += gross - afterFee(gross);
  }
  curve.push(btc);
  let peak = curve[0]!;
  let num = 1n;
  let den = 1n;
  for (const e of curve) {
    if (e > peak) peak = e;
    if (e * den < num * peak) {
      num = e;
      den = peak;
    }
  }
  return { final: btc, score: (btc * num) / den, keepNum: num, keepDen: den, ddPpm: Number(((den - num) * 1_000_000n) / den), trades, rejected, fees, perAsset, tokens, curve };
}

/** The official rank order: at least one trade first, then the higher score, the higher final BTC, the earlier receipt. */
export function compareEntries(a: Result & { receipt: number }, b: Result & { receipt: number }): number {
  const ab = a.trades >= 1, bb = b.trades >= 1;
  if (ab !== bb) return ab ? -1 : 1;
  if (a.score !== b.score) return a.score > b.score ? -1 : 1;
  if (a.final !== b.final) return a.final > b.final ? -1 : 1;
  return a.receipt - b.receipt;
}

/** USD candles (floats) of an asset and BTC for the same 15 minutes, made into the BTC-quoted line the harness sends. */
export function quote(asset: string, t: number, a: number[], b: number[]): Line {
  // a, b: [open, high, low, close] in USD. Scale to integers first so the division matches the harness's shape.
  const S = 1e8;
  const ai = a.map((x) => BigInt(Math.round(x * S)));
  const bi = b.map((x) => BigInt(Math.round(x * S)));
  const o = (ai[0]! * ONE) / bi[0]!;
  const c = (ai[3]! * ONE) / bi[3]!;
  const hi = (ai[1]! * ONE) / bi[2]!;
  const lo = (ai[2]! * ONE) / bi[1]!;
  const max = (...xs: bigint[]) => xs.reduce((p, q) => (q > p ? q : p));
  const min = (...xs: bigint[]) => xs.reduce((p, q) => (q < p ? q : p));
  return { asset, t, o, h: max(o, c, hi), l: min(o, c, lo), c };
}
