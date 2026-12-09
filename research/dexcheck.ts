// Research only: compares the kit's DEX practice window with the CEX proxy over the same 3 days, and looks for
// structure specific to the DEX series (lag-1 autocorrelation, the gap between one close and the next open).
import { practice, history, ASSETS } from './data.ts';

const kit = process.argv[2]!;
const dex = practice(kit);
const t0 = dex[0]![0]!.t;
const all = history();
const i0 = all.findIndex((s) => s[0]?.t === t0);
const cex = all.slice(i0, i0 + dex.length);
for (const asset of ASSETS) {
  const series = (w: typeof dex) => w.map((s) => s.find((l) => l.asset === asset)!);
  const d = series(dex);
  const c = series(cex);
  const ret = (xs: { c: bigint }[]) => xs.map((x, i) => (i ? Math.log(Number(x.c) / Number(xs[i - 1]!.c)) : 0)).slice(1);
  const rd = ret(d);
  const rc = ret(c);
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
  const lag1 = (a: number[]) => corr(a.slice(1), a.slice(0, -1));
  const gaps = d.slice(1).map((x, i) => Math.log(Number(x.o) / Number(d[i]!.c)));
  const sd = (a: number[]) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
  console.log(
    `${asset}: 3d move dex ${(Math.log(Number(d.at(-1)!.c) / Number(d[0]!.o)) * 100).toFixed(2)}% cex ${(Math.log(Number(c.at(-1)!.c) / Number(c[0]!.o)) * 100).toFixed(2)}%  ` +
      `corr ${corr(rd, rc).toFixed(3)}  sd dex ${(sd(rd) * 100).toFixed(3)}% cex ${(sd(rc) * 100).toFixed(3)}%  ` +
      `lag1 dex ${lag1(rd).toFixed(3)} cex ${lag1(rc).toFixed(3)}  close->open gap sd ${(sd(gaps) * 100).toFixed(4)}% ` +
      `gap vs prev ret corr ${corr(gaps, rd).toFixed(3)}`,
  );
}
