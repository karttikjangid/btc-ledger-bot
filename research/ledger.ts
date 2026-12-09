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
  ddPpm: number;
  trades: number;
  curve: bigint[];
}

interface Order {
  asset: string;
  side: 'buy' | 'sell';
  amount: bigint;
}

const valueOf = (q: bigint, p: bigint): bigint => (q * p) / ONE;
const afterFee = (x: bigint): bigint => (x * FEE_KEEP) / BPS;

/** Runs `decide` over `steps` and scores it. decide gets the line exactly as the harness would write it. */
export function runWindow(steps: Step[], decide: (line: string) => string): Result {
  let btc = ONE;
  const qty = new Map<string, bigint>();
  const latest = new Map<string, bigint>();
  let pending: Order[] = [];
  let trades = 0;
  const curve: bigint[] = [ONE];
  const equity = (): bigint => {
    let e = btc;
    for (const [a, q] of qty) if (q > 0n) e += valueOf(q, latest.get(a)!);
    return e;
  };
  const last = steps.length - 1;
  steps.forEach((step, k) => {
    const opens = new Map(step.map((l) => [l.asset, l.o]));
    for (const p of pending) {
      const open = opens.get(p.asset);
      if (open === undefined) continue;
      if (p.side === 'buy') {
        const q = (afterFee(p.amount) * ONE) / open;
        if (q === 0n) continue;
        btc -= p.amount;
        qty.set(p.asset, (qty.get(p.asset) ?? 0n) + q);
      } else {
        btc += afterFee(valueOf(p.amount, open));
        qty.set(p.asset, (qty.get(p.asset) ?? 0n) - p.amount);
      }
      trades += 1;
    }
    pending = [];
    for (const l of step) {
      latest.set(l.asset, l.c);
      const text = `{"asset":"${l.asset}","t":${l.t},"open":"${l.o}","high":"${l.h}","low":"${l.l}","close":"${l.c}","volume":"0"}`;
      let d: { action?: unknown; pct?: unknown };
      try {
        d = JSON.parse(decide(text));
      } catch {
        continue;
      }
      if (d.action !== 'buy' && d.action !== 'sell') continue;
      const pct = d.pct;
      if (typeof pct !== 'number' || !Number.isInteger(pct) || pct < 20 || pct > 100) continue;
      if (k === last) continue;
      const want = (equity() * BigInt(pct)) / 100n;
      if (d.action === 'buy') {
        const waiting = pending.reduce((s, p) => (p.side === 'buy' ? s + p.amount : s), 0n);
        if (want > btc - waiting) continue;
        pending.push({ asset: l.asset, side: 'buy', amount: want });
      } else {
        const selling = pending.reduce((s, p) => (p.side === 'sell' && p.asset === l.asset ? s + p.amount : s), 0n);
        const left = (qty.get(l.asset) ?? 0n) - selling;
        if (left <= 0n) continue;
        const q = (want * ONE) / l.c;
        if (q === 0n) continue;
        pending.push({ asset: l.asset, side: 'sell', amount: q >= left ? left : q });
      }
    }
    curve.push(equity());
  });
  for (const [a, q] of qty) if (q > 0n) btc += afterFee(valueOf(q, latest.get(a)!));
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
  return { final: btc, score: (btc * num) / den, ddPpm: Number(((den - num) * 1_000_000n) / den), trades, curve };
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
