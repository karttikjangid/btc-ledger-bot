// Research only: is the DEX ratio's deviation from the CEX ratio (a pool dislocation) persistent, and does it predict
// the one-bar return a fill at the next open earns? Practice window only (the one DEX sample the kit has).
import { practice, history, ASSETS } from './data.ts';

const kit = process.argv[2]!;
const dex = practice(kit);
const t0 = dex[0]![0]!.t;
const all = history();
const i0 = all.findIndex((s) => s[0]?.t === t0);
const cex = all.slice(i0, i0 + dex.length);
const corr = (a: number[], b: number[]) => {
  const ma = a.reduce((s, x) => s + x, 0) / a.length;
  const mb = b.reduce((s, x) => s + x, 0) / b.length;
  let sab = 0, saa = 0, sbb = 0;
  a.forEach((x, i) => {
    sab += (x - ma) * (b[i]! - mb);
    saa += (x - ma) ** 2;
    sbb += (b[i]! - mb) ** 2;
  });
  return sab / Math.sqrt(saa * sbb);
};
for (const asset of ASSETS) {
  const d = dex.map((s) => s.find((l) => l.asset === asset)!);
  const c = cex.map((s) => s.find((l) => l.asset === asset)!);
  const dev = d.map((x, i) => Math.log(Number(x.c) / Number(c[i]!.c)));
  const m = dev.reduce((s, x) => s + x, 0) / dev.length;
  const devc = dev.map((x) => x - m);
  const sd = Math.sqrt(devc.reduce((s, x) => s + x * x, 0) / devc.length);
  // next one-bar trade return: fill at d[i+1].o, exit at d[i+2].o
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i + 2 < d.length; i++) {
    xs.push(devc[i]!);
    ys.push(Math.log(Number(d[i + 2]!.o) / Number(d[i + 1]!.o)));
  }
  const slope = corr(xs, ys) * Math.sqrt(ys.reduce((s, y) => s + y * y, 0) / xs.reduce((s, x) => s + x * x, 0));
  console.log(`${asset}: dev sd ${(sd * 100).toFixed(3)}%  dev lag1 ${corr(devc.slice(1), devc.slice(0, -1)).toFixed(3)}  corr(dev, next trade ret) ${corr(xs, ys).toFixed(3)} slope ${slope.toFixed(3)}`);
}
