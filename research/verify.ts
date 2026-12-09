// Research only: checks research/ledger.ts against grade-local by scoring the kit's momentum rule on the practice
// window (grade-local printed score 620892344722, final 787967223127, 440 trades).
import { practice } from './data.ts';
import { runWindow } from './ledger.ts';

const kit = process.argv[2]!;
const held = new Map<string, boolean>();
const pend = new Map<string, { side: string; t: number } | null>();
const r = runWindow(practice(kit), (line) => {
  const c = JSON.parse(line);
  const p = pend.get(c.asset);
  if (p && c.t === p.t + 900000) held.set(c.asset, p.side === 'buy');
  pend.set(c.asset, null);
  const o = BigInt(c.open);
  const k = BigInt(c.close);
  if (k > o && !held.get(c.asset)) {
    pend.set(c.asset, { side: 'buy', t: c.t });
    return '{"action":"buy","pct":20}';
  }
  if (k < o && held.get(c.asset)) {
    pend.set(c.asset, { side: 'sell', t: c.t });
    return '{"action":"sell","pct":100}';
  }
  return '{"action":"hold"}';
});
console.log({ score: r.score, final: r.final, trades: r.trades, ddPpm: r.ddPpm });
