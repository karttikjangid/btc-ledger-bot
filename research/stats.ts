// Research only: how predictable are ETH/SOL/RAY priced in BTC at 15-minute to day horizons? Prints the
// autocorrelation of returns and the mean forward return after large trailing moves, per asset.
import { history, ASSETS } from './data.ts';

const all = history();
for (const asset of ASSETS) {
  const px: number[] = [];
  for (const s of all) {
    const l = s.find((x) => x.asset === asset);
    px.push(l ? Number(l.c) : px[px.length - 1] ?? NaN);
  }
  const lr = px.map((p, i) => (i === 0 ? 0 : Math.log(p / px[i - 1]!)));
  const ac = (lag: number) => {
    let sxy = 0, sxx = 0;
    for (let i = lag + 1; i < lr.length; i++) {
      sxy += lr[i]! * lr[i - lag]!;
      sxx += lr[i]! * lr[i]!;
    }
    return sxy / sxx;
  };
  const sd = Math.sqrt(lr.reduce((s, x) => s + x * x, 0) / lr.length);
  console.log(`${asset}: 15m sd ${(sd * 100).toFixed(3)}%  3d sd ~${(sd * Math.sqrt(288) * 100).toFixed(2)}%  ac1 ${ac(1).toFixed(3)} ac2 ${ac(2).toFixed(3)} ac4 ${ac(4).toFixed(3)}`);
  // Forward return over h steps after the trailing n-step return is in its top or bottom decile.
  for (const [n, h] of [[1, 1], [4, 4], [16, 16], [48, 48], [96, 96]] as const) {
    const pairs: [number, number][] = [];
    for (let i = n; i + h < px.length; i++) pairs.push([Math.log(px[i]! / px[i - n]!), Math.log(px[i + h]! / px[i]!)]);
    const sorted = pairs.map((p) => p[0]).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.05)]!;
    const hi = sorted[Math.floor(sorted.length * 0.95)]!;
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
    const up = pairs.filter((p) => p[0] >= hi).map((p) => p[1]);
    const dn = pairs.filter((p) => p[0] <= lo).map((p) => p[1]);
    console.log(`  n=${n} h=${h}: after top5% (>${(hi * 100).toFixed(2)}%) fwd ${(mean(up) * 100).toFixed(3)}%, after bottom5% (<${(lo * 100).toFixed(2)}%) fwd ${(mean(dn) * 100).toFixed(3)}%, all ${(mean(pairs.map((p) => p[1])) * 100).toFixed(3)}%`);
  }
}
