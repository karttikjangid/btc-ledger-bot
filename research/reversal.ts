// Research only: after a sharp 15-minute drop (return below -k times the asset's running volatility), what does a
// one-bar long earn from the fill (next open) to the exit (the open after)? Practice (DEX) window vs CEX history.
import { practice, history, ASSETS } from './data.ts';
import type { Step } from './ledger.ts';

function study(steps: Step[], k: number) {
  const out: Record<string, { n: number; mean: number }> = {};
  for (const asset of ASSETS) {
    const s = steps.map((st) => st.find((l) => l.asset === asset));
    let v = 0;
    let n = 0;
    const gains: number[] = [];
    for (let i = 1; i + 2 < s.length; i++) {
      const a = s[i - 1], b = s[i], f = s[i + 1], x = s[i + 2];
      if (!a || !b || !f || !x) continue;
      const r = Math.log(Number(b.c) / Number(a.c));
      n += 1;
      if (n > 16 && r < -k * Math.sqrt(v)) gains.push(Math.log(Number(x.o) / Number(f.o)));
      v += (r * r - v) / Math.min(n, 96);
    }
    out[asset] = { n: gains.length, mean: gains.reduce((p, q) => p + q, 0) / Math.max(1, gains.length) };
  }
  return out;
}

const kit = process.argv[2]!;
const dex = practice(kit);
const cex = history();
for (const k of [1.5, 2, 2.5, 3, 4]) {
  const d = study(dex, k);
  const c = study(cex, k);
  console.log(
    `k=${k}: ` +
      ASSETS.map((a) => `${a} dex n=${d[a]!.n} ${(d[a]!.mean * 100).toFixed(3)}% | cex n=${c[a]!.n} ${(c[a]!.mean * 100).toFixed(3)}%`).join('   '),
  );
}
