// Research only (never run by the bot): downloads public 15-minute USDT candles for BTC, ETH, SOL and RAY so that
// strategies can be tried on many 3-day windows, not just the one practice window the kit ships.
// Output: research/data/<SYM>.json, an array of [openTimeMs, open, high, low, close] numbers.
// Usage: node research/fetch.mjs [days=730]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'data');
mkdirSync(out, { recursive: true });

const days = Number(process.argv[2] ?? 730);
const STEP = 15 * 60_000;
const end = Math.floor(Date.now() / STEP) * STEP;
const start = end - days * 86_400_000;

async function fetchSymbol(sym) {
  const rows = [];
  let from = start;
  while (from < end) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=15m&limit=1000&startTime=${from}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${sym}: HTTP ${res.status}`);
    const batch = await res.json();
    if (batch.length === 0) break;
    for (const k of batch) rows.push([k[0], +k[1], +k[2], +k[3], +k[4]]);
    from = batch[batch.length - 1][0] + STEP;
  }
  return rows;
}

for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'RAYUSDT']) {
  const rows = await fetchSymbol(sym);
  writeFileSync(join(out, `${sym.replace('USDT', '')}.json`), JSON.stringify(rows));
  console.log(sym, rows.length, new Date(rows[0][0]).toISOString(), new Date(rows[rows.length - 1][0]).toISOString());
}
