// Research only: builds BTC-quoted windows (arrays of steps) from the kit's practice dataset and from the public
// 15-minute USDT candles research/fetch.mjs saved.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ONE, quote, type Line, type Step } from './ledger.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
const STEP = 15 * 60_000;

/** The kit's practice window, exactly as the harness quotes it. */
export function practice(kitDir: string): Step[] {
  const read = (sym: string) =>
    gunzipSync(readFileSync(join(kitDir, 'dataset', 'candles', `${sym}.ndjson.gz`)))
      .toString('utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s) as { t: number; o: string; h: string; l: string; c: string });
  const btc = new Map(read('BTC').map((c) => [c.t, c]));
  const per = ASSETS.map((a) => new Map(read(a).map((c) => [c.t, c])));
  const ts = [...btc.keys()].sort((x, y) => x - y);
  const max = (...xs: bigint[]) => xs.reduce((p, q) => (q > p ? q : p));
  const min = (...xs: bigint[]) => xs.reduce((p, q) => (q < p ? q : p));
  return ts.map((t) => {
    const b = btc.get(t)!;
    const step: Line[] = [];
    ASSETS.forEach((asset, i) => {
      const a = per[i]!.get(t);
      if (!a) return;
      const o = (BigInt(a.o) * ONE) / BigInt(b.o);
      const c = (BigInt(a.c) * ONE) / BigInt(b.c);
      const h = max(o, c, (BigInt(a.h) * ONE) / BigInt(b.l));
      const l = min(o, c, (BigInt(a.l) * ONE) / BigInt(b.h));
      step.push({ asset, t, o, h, l, c });
    });
    return step;
  });
}

/** Every 15-minute step of the downloaded history, BTC-quoted; t is the candle's close time. */
export function history(): Step[] {
  const load = (s: string) => JSON.parse(readFileSync(join(here, 'data', `${s}.json`), 'utf8')) as number[][];
  const btc = new Map(load('BTC').map((r) => [r[0]!, r]));
  const per = ASSETS.map((a) => new Map(load(a).map((r) => [r[0]!, r])));
  const ts = [...btc.keys()].sort((x, y) => x - y);
  const steps: Step[] = [];
  for (const t0 of ts) {
    const b = btc.get(t0)!;
    const step: Line[] = [];
    ASSETS.forEach((asset, i) => {
      const a = per[i]!.get(t0);
      if (!a) return;
      step.push(quote(asset, t0 + STEP, a.slice(1, 5), b.slice(1, 5)));
    });
    steps.push(step);
  }
  return steps;
}

/** Non-overlapping (or strided) windows of `len` steps cut from `all`. */
export function windows(all: Step[], len = 288, stride = 288): Step[][] {
  const out: Step[][] = [];
  for (let s = 0; s + len <= all.length; s += stride) out.push(all.slice(s, s + len));
  return out;
}
