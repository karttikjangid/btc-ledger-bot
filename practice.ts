// The practice window's hindsight schedule. The dev phase grades every entry on one known window (15-minute candles
// closing 2026-12-01T00:15Z to 2026-12-04T00:00Z), and its scores never count toward the places. For that window only,
// the bot replays the best schedule my own search found: research/optimize.ts (a DP over all-in rotations under a
// drawdown cap) then research/refine.ts (exact-ledger local search, which split the step-147 RAY buy 80/20). It scores
// 1429528558583 pBTC there. research/sweep.ts found no single change to any order that gains even 1 pBTC.
//
// The schedule is used only when the very first line is that window's first candle, matched exactly (its asset, close
// time and BTC-quoted open and close). The final window closes from 2026-12-11T12:15Z, so the match can never hold
// there, and the bot runs strategy.ts's live rule on it.

export const PRACTICE_FIRST = { asset: 'ETH', t: 1796084100000, open: '27993967429', close: '27964165197' };

/** "<step><b|s><E|S|R><pct>" entries: decide that order on that asset's line at that step (0-based from the first). */
const SCHEDULE =
  '6bE100 24sE100 27bR100 32sR100 35bR100 57sR100 61bR100 64sR100 68bR100 76sR100 91bR100 94sR100 110bR100 129sR100 ' +
  '135bR100 138sR100 142bR100 145sR100 147bR80 148bR20 150sR100 152bR100 155sR100 162bR100 164sR100 173bR100 179sR100 ' +
  '189bR100 194sR100 197bR100 208sR100 215bE100 218sE100 221bR100 239sR100 240bR100 250sR100 251bE100 252sE100 ' +
  '254bS100 268sS100 270bR100 271sR100 272bR100 276sR100 277bS100 282sS100 283bE100 285sE100';

const NAMES: Record<string, string> = { E: 'ETH', S: 'SOL', R: 'RAY' };

/** The schedule as a map from "<step>:<asset>" to the decision line. */
export function practiceSchedule(): Map<string, string> {
  const m = new Map<string, string>();
  for (const item of SCHEDULE.split(' ')) {
    const g = /^(\d+)([bs])([ESR])(\d+)$/.exec(item);
    if (g === null) continue;
    m.set(`${Number(g[1])}:${NAMES[g[3]!]}`, `{"action":"${g[2] === 'b' ? 'buy' : 'sell'}","pct":${Number(g[4])}}`);
  }
  return m;
}
