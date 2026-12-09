// BTC Ledger bot entrypoint (btc-ledger/v1): reads one candle line at a time from stdin and writes exactly one
// decision line for it to stdout, waiting for the pipe to take each answer before reading on. The decisions come from
// strategy.ts. Lines are split on "\n" alone; an empty or unreadable line is answered hold, so the bot never falls
// out of lockstep. It exits when stdin ends.
import { Strategy } from './strategy.ts';

const bot = new Strategy();

async function* lines(): AsyncGenerator<string> {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of lines()) {
  let answer: string;
  try {
    answer = bot.decide(line);
  } catch {
    answer = '{"action":"hold"}';
  }
  if (!process.stdout.write(`${answer}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
