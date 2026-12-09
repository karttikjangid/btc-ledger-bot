// Research only: CEX history made to look like the DEX series the grader replays. The practice window shows each
// ratio's DEX close strays from the CEX ratio by 0.13-0.16% (sd), mostly shared: ETH-SOL correlate 0.95 (ETH is priced
// through the SOL/USDC pool), each with RAY about 0.6 (the cbBTC/USDC pool divides all three). research/dislocation.ts
// measured it; this adds noise with that structure (lag-1 persistence 0.15) to each close, and the same noise to the
// next open (an open is the pool sample seconds after the close). Seeded, so every run is the same.
import { type Step } from './ledger.ts';

function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

export function pseudoDex(steps: Step[], seed = 1, scale = 1): Step[] {
  const u = rng(seed);
  const gauss = () => {
    const a = Math.max(1e-12, u());
    return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * u());
  };
  const rho = 0.15;
  const k = Math.sqrt(1 - rho * rho);
  const sd = { b: 0.00113 * scale, s: 0.00061 * scale, ETH: 0.00015 * scale, SOL: 0.00039 * scale, RAY: 0.00115 * scale };
  let b = 0, s = 0;
  const e: Record<string, number> = { ETH: 0, SOL: 0, RAY: 0 };
  let prev: Record<string, number> = { ETH: 0, SOL: 0, RAY: 0 };
  return steps.map((step) => {
    b = rho * b + k * sd.b * gauss();
    s = rho * s + k * sd.s * gauss();
    for (const a of ['ETH', 'SOL', 'RAY'] as const) e[a] = rho * e[a]! + k * sd[a] * gauss();
    const noise: Record<string, number> = { ETH: b + s + e.ETH!, SOL: b + s + e.SOL!, RAY: b + e.RAY! };
    const out = step.map((l) => {
      const mo = BigInt(Math.round(Math.exp(prev[l.asset]!) * 1e9));
      const mc = BigInt(Math.round(Math.exp(noise[l.asset]!) * 1e9));
      const o = (l.o * mo) / 1_000_000_000n;
      const c = (l.c * mc) / 1_000_000_000n;
      return { ...l, o, c, h: o > c ? (l.h > o ? l.h : o) : l.h > c ? l.h : c, l: o < c ? (l.l < o ? l.l : o) : l.l < c ? l.l : c };
    });
    prev = noise;
    return out;
  });
}
