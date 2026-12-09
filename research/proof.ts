// Research only: proves research/ledger.ts replicates the server. For each graded entry it takes the repository at
// the entry's commit (git archive), runs that commit's own main.ts as a process on the practice window's lines exactly
// as the harness writes them, rebuilds the action log the harness records ({dataset_sha256, decisions, format, lines,
// protocol} as canonical JSON) and its sha256, replays the decisions through research/ledger.ts, and compares every
// recorded field with the server's record in the public export (/export/<slug>.jsonl).
// Usage: node research/proof.ts <kit dir> <export.jsonl> <commit>=<submission id> ...
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { practice } from './data.ts';
import { lineOf, runWindow } from './ledger.ts';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const [kit, exportFile, ...pairs] = process.argv.slice(2);
const steps = practice(kit!);
const lines = steps.flat().map(lineOf);
const exported = readFileSync(exportFile!, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const competition = exported.find((l) => l.type === 'competition');
const datasetSha = competition.phases.find((p: { key: string }) => p.key === 'dev').dataset_sha256 as string;

const tokenOf = (answer: string): string => {
  // the harness's tokenOf(parseDecision(line))
  let x: Record<string, unknown>;
  try {
    x = JSON.parse(answer);
  } catch {
    return 'x';
  }
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return 'x';
  const keys = Object.keys(x).sort().join(',');
  if (x.action === 'hold') return keys === 'action' ? 'h' : 'x';
  if ((x.action !== 'buy' && x.action !== 'sell') || keys !== 'action,pct') return 'x';
  const pct = x.pct;
  if (typeof pct !== 'number' || !Number.isInteger(pct) || pct < 20 || pct > 100) return 'x';
  return `${x.action === 'buy' ? 'b' : 's'}${pct}`;
};
const lineOfToken = (t: string) => (t === 'x' ? '' : t === 'h' ? '{"action":"hold"}' : `{"action":"${t[0] === 'b' ? 'buy' : 'sell'}","pct":${Number(t.slice(1))}}`);

let allOk = true;
for (const pair of pairs) {
  const [commit, id] = pair.split('=') as [string, string];
  const dir = mkdtempSync(join(tmpdir(), 'btc-proof-'));
  execFileSync('sh', ['-c', `git -C "${repo}" archive ${commit} | tar -x -C "${dir}"`]);
  const out = execFileSync('node', [join(dir, 'main.ts')], { input: lines.map((l) => `${l}\n`).join('') }).toString('utf8');
  const answers = out.split('\n').slice(0, -1);
  const tokens = answers.map(tokenOf);
  const log = { dataset_sha256: datasetSha, decisions: tokens, format: 'agent-fun/action-log/v1', lines: lines.length, protocol: 'agent-fun/btc-ledger/v1' };
  const sha = createHash('sha256').update(JSON.stringify(log)).digest('hex'); // keys already in code-unit order
  let i = 0;
  const r = runWindow(steps, () => lineOfToken(tokens[i++]!));
  const entry = exported.find((l) => l.id === id);
  const run = entry.runs.find((x: { phase: string }) => x.phase === 'dev');
  const m = run.result.performance.metrics;
  const mine: Record<string, string> = {
    action_log_sha256: sha,
    lines: String(lines.length),
    score_pbtc: String(r.score),
    final_pbtc: String(r.final),
    keep_num: String(r.keepNum),
    keep_den: String(r.keepDen),
    drawdown_ppm: String(r.ddPpm),
    trades: String(r.trades),
    rejected: String(r.rejected),
    fees_pbtc: String(r.fees),
    per_asset: JSON.stringify(['ETH', 'SOL', 'RAY'].map((a) => [a, r.perAsset.get(a)!.trades, String(r.perAsset.get(a)!.fees)])),
  };
  const server: Record<string, string> = {
    action_log_sha256: run.action_log_sha256,
    lines: String(m.lines),
    score_pbtc: m.score_pbtc,
    final_pbtc: m.final_pbtc,
    keep_num: m.keep_num,
    keep_den: m.keep_den,
    drawdown_ppm: String(m.drawdown_ppm),
    trades: String(m.trades),
    rejected: String(m.rejected),
    fees_pbtc: m.fees_pbtc,
    per_asset: JSON.stringify(m.per_asset.map((p: { asset: string; trades: number; fees_pbtc: string }) => [p.asset, p.trades, p.fees_pbtc])),
  };
  console.log(`entry ${id} @ ${commit}:`);
  for (const k of Object.keys(mine)) {
    const ok = mine[k] === server[k];
    allOk &&= ok;
    console.log(`  ${ok ? 'MATCH' : 'DIFF '} ${k.padEnd(18)} ${mine[k]}${ok ? '' : `  (server ${server[k]})`}`);
  }
}
console.log(allOk ? 'every field matches the server, to the last pBTC and the action-log hash' : 'MISMATCH');
