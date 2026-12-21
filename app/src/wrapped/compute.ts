// Tribe Wrapped: turns a year of sessions into one player's "hand" of stats.
// Pure functions only, so the whole thing can be tested against plain data.
import type { Session } from '../types';
import type { LuckLeaderboardEntry, PlayerStyleStats } from '../api';

export const WRAPPED_YEAR = 2026;
const TZ = 'Pacific/Auckland';
const HOUR = 3_600_000;

/* ------------------------------------------------------------------ */
/* Per-night rows                                                      */
/* ------------------------------------------------------------------ */

export interface Night {
  sessionId: string;
  date: string;            // YYYY-MM-DD
  note: string;
  online: boolean;
  buyIn: number;
  /** null when the player never cashed out (no result recorded). */
  pnl: number | null;
  rebuys: number;
  stacked: number;
  topUps: number;
  stackNotes: string[];
  /** Hours at the table, live games only, when the timestamps make sense. */
  hours: number | null;
}

export interface PlayerYear {
  key: string;
  name: string;
  nights: Night[];          // date order, oldest first
  results: Night[];         // nights with a recorded result
  totalPnl: number;
  totalBuyIn: number;
  wins: number;
  losses: number;
  rebuys: number;
  stacked: number;
  topUps: number;
  hours: number;
  online: number;
  live: number;
}

const normName = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();
const isRakeName = (k: string) => k === 'rake' || k === 'donation' || k === 'donations';
const ts = (t: number | string | undefined | null) =>
  t == null ? NaN : typeof t === 'number' ? t : new Date(t).getTime();

export function yearSessions(sessions: Session[], year = WRAPPED_YEAR): Session[] {
  return sessions
    .filter((s) => s.status === 'completed' && String(s.date).startsWith(String(year)))
    .sort((a, b) => a.date.localeCompare(b.date) || ts(a.createdAt) - ts(b.createdAt));
}

/** Session length from its first buy-in to its last cash-out, live games only. */
export function sessionHours(s: Session): number | null {
  if (s.gameType === 'online') return null;
  const ins = s.players.flatMap((p) => p.buyIns.map((b) => ts(b.timestamp))).filter(Number.isFinite);
  const outs = s.players.map((p) => ts(p.cashOut?.timestamp)).filter(Number.isFinite);
  if (!ins.length || !outs.length) return null;
  const h = (Math.max(...outs) - Math.min(...ins)) / HOUR;
  return h >= 1 && h <= 12 ? h : null;
}

/** Minutes after noon (so 1am sorts after 11pm) of a session's last cash-out, NZ time. */
export function sessionEndMinutes(s: Session): number | null {
  if (sessionHours(s) == null) return null;
  const end = Math.max(...s.players.map((p) => ts(p.cashOut?.timestamp)).filter(Number.isFinite));
  const parts = new Intl.DateTimeFormat('en-NZ', { timeZone: TZ, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date(end));
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  const m = Number(parts.find((p) => p.type === 'minute')?.value);
  return ((h * 60 + m - 720) % 1440 + 1440) % 1440;
}

export function formatEndMinutes(min: number): string {
  const total = (min + 720) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
}

export function buildPlayers(sessions: Session[]): Map<string, PlayerYear> {
  const players = new Map<string, PlayerYear>();
  const spellings = new Map<string, Map<string, number>>();

  for (const s of sessions) {
    const sHours = sessionHours(s);
    // One player can be listed twice in a session before it is merged: fold them.
    const byKey = new Map<string, Night & { missingCashOut: boolean; first: number; out: number }>();
    for (const p of s.players) {
      const key = normName(p.name);
      if (!key || isRakeName(key)) continue;
      const sp = spellings.get(key) ?? new Map<string, number>();
      sp.set(p.name.trim(), (sp.get(p.name.trim()) ?? 0) + 1);
      spellings.set(key, sp);

      const row = byKey.get(key) ?? {
        sessionId: s.id, date: s.date, note: (s.notes ?? '').trim(), online: s.gameType === 'online',
        buyIn: 0, pnl: 0, rebuys: 0, stacked: 0, topUps: 0, stackNotes: [], hours: null,
        missingCashOut: false, first: Infinity, out: -Infinity,
      };
      for (const b of p.buyIns) {
        row.buyIn += b.amount;
        row.first = Math.min(row.first, ts(b.timestamp));
        if (b.isRebuy) {
          row.rebuys += 1;
          if (b.rebuyType === 'stacked') row.stacked += 1;
          if (b.rebuyType === 'top-up') row.topUps += 1;
          if (b.stackedHand && b.stackedHand.trim()) row.stackNotes.push(b.stackedHand.trim());
        }
      }
      if (p.cashOut == null) row.missingCashOut = true;
      else {
        row.pnl = (row.pnl ?? 0) + p.cashOut.amount;
        row.out = Math.max(row.out, ts(p.cashOut.timestamp));
      }
      byKey.set(key, row);
    }

    for (const [key, row] of byKey) {
      const { missingCashOut, first, out, ...night } = row;
      night.pnl = missingCashOut ? null : round2((night.pnl ?? 0) - night.buyIn);
      if (sHours != null) {
        const own = (out - first) / HOUR;
        night.hours = Number.isFinite(own) && own >= 0.25 && own <= sHours + 0.25 ? own : sHours;
      }
      const py = players.get(key) ?? {
        key, name: key, nights: [], results: [], totalPnl: 0, totalBuyIn: 0, wins: 0, losses: 0,
        rebuys: 0, stacked: 0, topUps: 0, hours: 0, online: 0, live: 0,
      };
      py.nights.push(night);
      py.totalBuyIn += night.buyIn;
      py.rebuys += night.rebuys;
      py.stacked += night.stacked;
      py.topUps += night.topUps;
      py.hours += night.hours ?? 0;
      if (night.online) py.online += 1; else py.live += 1;
      if (night.pnl != null) {
        py.results.push(night);
        py.totalPnl = round2(py.totalPnl + night.pnl);
        if (night.pnl > 0) py.wins += 1;
        if (night.pnl < 0) py.losses += 1;
      }
      players.set(key, py);
    }
  }

  // Show the spelling people used most ("Daniel Y", not "Daniel y").
  for (const [key, py] of players) {
    const sp = [...(spellings.get(key) ?? new Map()).entries()].sort((a, b) => b[1] - a[1]);
    const best = sp.find(([n]) => /^[A-Z]/.test(n))?.[0] ?? sp[0]?.[0] ?? key;
    py.name = best.charAt(0).toUpperCase() + best.slice(1);
  }
  return players;
}

/* ------------------------------------------------------------------ */
/* Money flow: who took it off whom (an estimate)                      */
/* ------------------------------------------------------------------ */

/** flows.get(loser).get(winner) = money estimated to have moved. Each losing
 *  night is split across that night's winners in proportion to their wins:
 *  the tracker records stacks, not who won which pot. */
export function moneyFlows(sessions: Session[]): Map<string, Map<string, number>> {
  const flows = new Map<string, Map<string, number>>();
  const players = buildPlayers(sessions);
  const bySession = new Map<string, { key: string; pnl: number }[]>();
  for (const py of players.values()) {
    for (const n of py.results) {
      const list = bySession.get(n.sessionId) ?? [];
      list.push({ key: py.key, pnl: n.pnl as number });
      bySession.set(n.sessionId, list);
    }
  }
  for (const rows of bySession.values()) {
    const winners = rows.filter((r) => r.pnl > 0);
    const won = winners.reduce((a, r) => a + r.pnl, 0);
    if (won <= 0) continue;
    for (const loser of rows.filter((r) => r.pnl < 0)) {
      const m = flows.get(loser.key) ?? new Map<string, number>();
      for (const w of winners) m.set(w.key, (m.get(w.key) ?? 0) + (-loser.pnl * w.pnl) / won);
      flows.set(loser.key, m);
    }
  }
  return flows;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const capitalise = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
function round2(n: number) { return Math.round(n * 100) / 100; }
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);
function stdev(xs: number[]) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}
/** Share of the group below `v` (ties count half): 0 = lowest, 1 = highest. */
export function percentile(v: number, all: number[]): number {
  if (all.length <= 1) return 0.5;
  const below = all.filter((x) => x < v).length;
  const equal = all.filter((x) => x === v).length;
  return (below + Math.max(0, equal - 1) / 2) / (all.length - 1);
}
function monthName(ym: string) {
  return new Date(`${ym}-01T12:00:00Z`).toLocaleString('en-NZ', { month: 'long', timeZone: 'UTC' });
}
export function shortDate(d: string) {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A stack note worth quoting: names a hand or an opponent, nothing rude. */
export function quotableNote(n: string): boolean {
  if (n.length < 3 || n.length > 48) return false;
  if (/tranny|fag|retard|nigg|cunt|rape/i.test(n)) return false;
  return /\b([AKQJT2-9][AKQJT2-9]s?|aces|kings|queens|10|v|vs|bomb|plo|straight|flush|trips|set|boat|quads|river|luckbox)\b/i.test(n);
}

/** A note that pits one hand against another, e.g. "KK v AA" or "set < flush". */
export function isHandDuel(n: string): boolean {
  return /(\bvs?\b|[<>])/i.test(n) && /\b([AKQJT2-9]{2}s?|aces|kings|queens|set|flush|straight|boat|quads|trips)\b/i.test(n);
}

/* ------------------------------------------------------------------ */
/* The tribe                                                           */
/* ------------------------------------------------------------------ */

export interface Award { name: string; value: string; detail?: string }

export interface TribeStats {
  sessions: number;
  players: number;
  moneyIn: number;
  rebuys: number;
  /** One per player per night: the denominator for tribe averages. */
  playerNights: number;
  liveHours: number;
  typicalFinish: string | null;
  mvp: Award | null;
  donor: Award | null;
  attendance: Award | null;
  improved: Award | null;
  biggestPot: Award | null;
  chaos: Award | null;
  luckiest: Award | null;
  marathon: Award | null;
}

export interface WrappedYear {
  year: number;
  sessions: Session[];
  players: Map<string, PlayerYear>;
  /** Keys of players with enough nights to be ranked. */
  regulars: string[];
  regularMin: number;
  flows: Map<string, Map<string, number>>;
  tribe: TribeStats;
}

const money = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-NZ')}`;
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${money(n)}`;
export { money, signed };

function halves(py: PlayerYear) {
  const h1 = py.results.filter((n) => n.date.slice(5, 7) <= '06').map((n) => n.pnl as number);
  const h2 = py.results.filter((n) => n.date.slice(5, 7) > '06').map((n) => n.pnl as number);
  return { h1, h2 };
}

export function buildYear(allSessions: Session[], luck: LuckLeaderboardEntry[] = [], year = WRAPPED_YEAR): WrappedYear {
  const sessions = yearSessions(allSessions, year);
  const players = buildPlayers(sessions);
  const flows = moneyFlows(sessions);
  // Regulars: enough nights to rank fairly. A smaller group needs fewer.
  const regularMin = Math.max(2, Math.min(5, Math.ceil(sessions.length * 0.08)));
  let regulars = [...players.values()].filter((p) => p.results.length >= regularMin).map((p) => p.key);
  if (regulars.length < 3) regulars = [...players.values()].filter((p) => p.results.length > 0).map((p) => p.key);

  const regs = regulars.map((k) => players.get(k)!);
  const byPnl = [...regs].sort((a, b) => b.totalPnl - a.totalPnl);
  const byNights = [...players.values()].sort((a, b) => b.nights.length - a.nights.length);

  let biggestPot: Award | null = null;
  let chaos: Award | null = null;
  let marathon: Award | null = null;
  let potMax = 0, chaosMax = 0, longest = 0, liveHours = 0;
  const ends: number[] = [];
  for (const s of sessions) {
    const pot = sum(s.players.map((p) => sum(p.buyIns.map((b) => b.amount))));
    if (pot > potMax) { potMax = pot; biggestPot = { name: shortDate(s.date), value: money(pot), detail: s.notes?.trim() || undefined }; }
    const rebuys = sum(s.players.map((p) => p.buyIns.filter((b) => b.isRebuy).length));
    if (rebuys > chaosMax) { chaosMax = rebuys; chaos = { name: shortDate(s.date), value: `${rebuys} rebuys`, detail: s.notes?.trim() || undefined }; }
    const h = sessionHours(s);
    if (h != null) {
      liveHours += h;
      if (h > longest) { longest = h; marathon = { name: shortDate(s.date), value: `${h.toFixed(1)} hours`, detail: s.notes?.trim() || undefined }; }
    }
    const e = sessionEndMinutes(s);
    if (e != null) ends.push(e);
  }
  ends.sort((a, b) => a - b);
  const typicalFinish = ends.length ? formatEndMinutes(Math.round(ends[Math.floor(ends.length / 2)] / 5) * 5) : null;

  let improved: Award | null = null;
  let bestJump = 0;
  for (const p of regs) {
    const { h1, h2 } = halves(p);
    if (h1.length < 3 || h2.length < 3) continue;
    const jump = mean(h2) - mean(h1);
    if (jump > bestJump) { bestJump = jump; improved = { name: p.name, value: `${signed(jump)} a night`, detail: `${signed(mean(h1))} → ${signed(mean(h2))} per night, first half to second` }; }
  }

  const known = new Set(regulars);
  const luckRows = luck.filter((l) => l.allInHands >= 5 && known.has(normName(l.playerName)));
  const lucky = [...luckRows].sort((a, b) => b.luckDelta - a.luckDelta)[0];

  const tribe: TribeStats = {
    sessions: sessions.length,
    players: players.size,
    moneyIn: sum([...players.values()].map((p) => p.totalBuyIn)),
    rebuys: sum([...players.values()].map((p) => p.rebuys)),
    playerNights: sum([...players.values()].map((p) => p.nights.length)),
    liveHours,
    typicalFinish,
    mvp: byPnl[0] && byPnl[0].totalPnl > 0 ? { name: byPnl[0].name, value: signed(byPnl[0].totalPnl) } : null,
    donor: byPnl.length > 1 && byPnl[byPnl.length - 1].totalPnl < 0
      ? { name: byPnl[byPnl.length - 1].name, value: signed(byPnl[byPnl.length - 1].totalPnl) } : null,
    attendance: byNights[0] ? { name: byNights[0].name, value: `${byNights[0].nights.length} of ${sessions.length} nights` } : null,
    improved,
    biggestPot,
    chaos,
    luckiest: lucky && lucky.luckDelta > 0
      ? { name: players.get(normName(lucky.playerName))?.name ?? lucky.playerName, value: `${signed(lucky.luckDelta)} over expected`, detail: `across ${lucky.allInHands} all-ins` } : null,
    marathon,
  };

  return { year, sessions, players, regulars, regularMin, flows, tribe };
}

/* ------------------------------------------------------------------ */
/* Archetypes                                                          */
/* ------------------------------------------------------------------ */

export type ArchetypeId =
  | 'shark' | 'maniac' | 'grinder' | 'rock' | 'station' | 'comeback'
  | 'hellmuth' | 'luckbox' | 'whale' | 'gambler' | 'cameo';

export interface Archetype {
  id: ArchetypeId;
  title: string;
  blurb: string;
  pro: string;
  proWhy: string;
  prediction: string;
}

const ARCHETYPES: Record<ArchetypeId, Omit<Archetype, 'id' | 'prediction'> & { prediction: (p: PlayerYear) => string }> = {
  shark: {
    title: 'The Shark',
    blurb: 'You win often, you win quietly, and the table pays for it.',
    pro: 'Phil Ivey',
    proWhy: 'Calm face, cold reads, and a habit of leaving with everyone else’s money.',
    prediction: () => 'someone finally asks you for lessons. You charge them for it at the table.',
  },
  maniac: {
    title: 'The Maniac',
    blurb: 'Raise first, think later. Every pot you touch gets bigger.',
    pro: 'Tom Dwan',
    proWhy: 'Fearless, relentless pressure, and the swings to prove it.',
    prediction: (p) => `${Math.max(p.rebuys + 5, 10)} rebuys, at least one legendary bluff, zero regrets.`,
  },
  grinder: {
    title: 'The Grinder',
    blurb: 'You show up, every time. Volume is a strategy and you are proof.',
    pro: 'Doyle Brunson',
    proWhy: 'Played more hours than anyone and treated every night like work.',
    prediction: (p) => `${p.nights.length + 10} nights. The chair has your shape now.`,
  },
  rock: {
    title: 'The Rock',
    blurb: 'Tight, patient, unmoved. When you bet, everyone folds.',
    pro: 'Dan Harrington',
    proWhy: '“Action Dan” — the most patient champion in the game.',
    prediction: () => 'you will play one hand per orbit and win most of them.',
  },
  station: {
    title: 'The Calling Station',
    blurb: 'You simply refuse to be bluffed. Sometimes that’s even right.',
    pro: 'Daniel Negreanu',
    proWhy: 'Famous for the soul-read call. You make a few of those a night.',
    prediction: () => 'you will call a river shove with third pair and be right exactly once. It will be worth it.',
  },
  comeback: {
    title: 'The Comeback Kid',
    blurb: 'Rough start, strong finish. The second half of the year was yours.',
    pro: 'Chris Moneymaker',
    proWhy: 'Nobody gave him a chance either.',
    prediction: () => 'you start where you left off, and the table is nervous about it.',
  },
  hellmuth: {
    title: 'The Bad-Beat Poet',
    blurb: 'You got it in good. The deck had other ideas. You have stories.',
    pro: 'Phil Hellmuth',
    proWhy: '“If there weren’t luck involved, I’d win every time.”',
    prediction: () => 'the deck owes you. Collection begins in January.',
  },
  luckbox: {
    title: 'The Luckbox',
    blurb: 'You ran hotter than the deck has any right to. The river loves you.',
    pro: 'Jamie Gold',
    proWhy: 'Ran so hot one summer the whole world remembered it.',
    prediction: () => 'the regression is coming. Just not yet.',
  },
  whale: {
    title: 'The Philanthropist',
    blurb: 'You keep this game alive. Everyone at the table is grateful.',
    pro: 'Andy Beal',
    proWhy: 'Brought the money, took on the best, kept coming back.',
    prediction: () => 'the year it all comes back. The tribe is (nervously) rooting for you.',
  },
  gambler: {
    title: 'The Gambler',
    blurb: 'Big nights, big losses, never boring. You came to play.',
    pro: 'Gus Hansen',
    proWhy: 'The Great Dane: any two cards, any time, all the swings.',
    prediction: () => 'at least one night you’ll talk about for years, in one direction or the other.',
  },
  cameo: {
    title: 'The Special Guest',
    blurb: 'A rare sighting at the table, and every visit was an event.',
    pro: 'Ben Affleck',
    proWhy: 'Drops into home games, plays hard, disappears again.',
    prediction: () => 'you become a regular. The tribe has decided.',
  },
};

export interface PlayerFeatures {
  nights: number;
  avg: number;
  winRate: number;
  swing: number;
  rebuysPerNight: number;
  stackedPerNight: number;
  buyInPerNight: number;
  total: number;
  improve: number | null;
  h1: number | null;
  h2: number | null;
  vpip: number | null;
  pfr: number | null;
  af: number | null;
  luck: number | null;
}

export function features(py: PlayerYear, style?: PlayerStyleStats, luck?: LuckLeaderboardEntry): PlayerFeatures {
  const pnls = py.results.map((n) => n.pnl as number);
  const { h1, h2 } = halves(py);
  const hasHands = style && style.handsDealt >= 250;
  return {
    nights: py.nights.length,
    avg: mean(pnls),
    winRate: py.results.length ? py.wins / py.results.length : 0,
    swing: stdev(pnls),
    rebuysPerNight: py.nights.length ? py.rebuys / py.nights.length : 0,
    stackedPerNight: py.nights.length ? py.stacked / py.nights.length : 0,
    buyInPerNight: py.nights.length ? py.totalBuyIn / py.nights.length : 0,
    total: py.totalPnl,
    improve: h1.length >= 3 && h2.length >= 3 ? mean(h2) - mean(h1) : null,
    h1: h1.length >= 3 ? mean(h1) : null,
    h2: h2.length >= 3 ? mean(h2) : null,
    vpip: hasHands ? style!.vpip : null,
    pfr: hasHands ? style!.pfr : null,
    af: hasHands ? style!.af ?? null : null,
    luck: luck && luck.allInHands >= 8 ? luck.luckDelta : null,
  };
}

type Pct = (f: keyof PlayerFeatures) => number | null;

/** Scores each archetype from where the player sits in the tribe (0..1). */
export function archetypeScores(f: PlayerFeatures, pct: Pct): Record<ArchetypeId, number> {
  const avg = (...xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? mean(v) : 0;
  };
  const inv = (x: number | null) => (x == null ? null : 1 - x);
  const aggro = pct('pfr') != null ? avg(pct('pfr'), pct('af')) : null;
  return {
    shark: f.total > 0 ? avg(pct('avg'), pct('winRate'), pct('total')) * 1.02 : 0,
    maniac: avg(pct('rebuysPerNight'), pct('swing'), pct('vpip'), aggro, pct('buyInPerNight')),
    grinder: avg(pct('nights'), pct('nights'), inv(pct('swing')), 1 - Math.abs((pct('avg') ?? 0.5) - 0.5) * 2) * 0.98,
    rock: avg(inv(pct('rebuysPerNight')), inv(pct('swing')), inv(pct('vpip')), inv(pct('buyInPerNight'))),
    station: pct('vpip') != null ? avg(pct('vpip'), inv(pct('pfr')), inv(pct('af')), inv(pct('winRate'))) : 0,
    comeback: f.improve != null && (f.h1 ?? 0) < 0 && (f.h2 ?? 0) > 0 ? avg(pct('improve'), pct('improve'), 0.75) : 0,
    hellmuth: f.total < 0 || (f.luck ?? 0) < 0 ? avg(pct('stackedPerNight'), inv(pct('luck')), inv(pct('luck'))) * 0.97 : 0,
    luckbox: f.luck != null && f.luck > 0 ? avg(pct('luck'), pct('luck'), pct('luck'), pct('total')) * 0.97 : 0,
    whale: f.total < 0 ? avg(inv(pct('total')), inv(pct('total')), pct('buyInPerNight'), pct('rebuysPerNight')) : 0,
    gambler: avg(pct('swing'), pct('swing'), pct('buyInPerNight')) * 0.97,
    cameo: 0,
  };
}

/* ------------------------------------------------------------------ */
/* One player's hand                                                   */
/* ------------------------------------------------------------------ */

export interface HoleCard { rank: string; suit: '♠' | '♥' | '♦' | '♣' }

export interface PlayerWrap {
  name: string;
  key: string;
  year: number;
  regular: boolean;
  // Bottom line
  totalPnl: number;
  rank: number | null;
  rankOf: number;
  wins: number;
  losses: number;
  nightsWithResult: number;
  roi: number | null;
  hotStreak: number;
  // Attendance
  nights: number;
  tribeSessions: number;
  attendanceRank: number;
  attendanceTopPct: number;
  favouriteDay: string | null;
  hours: number;
  live: number;
  online: number;
  /** One entry per tribe night of the year, in order: were you there? */
  attendance: boolean[];
  // Highs and lows
  /** January to December; null for a month with no result. */
  months: (number | null)[];
  /** Running total after each night with a result. */
  cumulative: number[];
  bestNight: Night | null;
  worstNight: Night | null;
  bestMonth: { name: string; pnl: number } | null;
  worstMonth: { name: string; pnl: number } | null;
  // Reloads and luck
  rebuys: number;
  stacked: number;
  topUps: number;
  rebuyRank: number;
  badBeat: { note: string; date: string } | null;
  luck: { delta: number; hands: number; actual: number; expected: number } | null;
  // Rivals
  nemesis: { name: string; amount: number; shared: number } | null;
  atm: { name: string; amount: number; shared: number } | null;
  // Archetype
  archetype: Archetype;
  styleTag: string | null;
  traits: { label: string; value: number; low: string; high: string }[];
  handsLogged: number;
  hole: [HoleCard, HoleCard];
  holeName: string;
}

export function longestStreak(results: Night[]): number {
  let best = 0, cur = 0;
  for (const n of results) {
    if ((n.pnl ?? 0) > 0) { cur += 1; best = Math.max(best, cur); } else cur = 0;
  }
  return best;
}

function holeCards(rankPct: number, total: number): { hole: [HoleCard, HoleCard]; name: string } {
  if (total > 0 && rankPct <= 0.2) return { hole: [{ rank: 'A', suit: '♠' }, { rank: 'A', suit: '♥' }], name: 'Pocket aces' };
  if (total > 0) return { hole: [{ rank: 'A', suit: '♠' }, { rank: 'K', suit: '♠' }], name: 'Ace-king suited' };
  if (rankPct < 0.75) return { hole: [{ rank: '9', suit: '♥' }, { rank: '8', suit: '♥' }], name: 'Nine-eight suited' };
  return { hole: [{ rank: '7', suit: '♣' }, { rank: '2', suit: '♦' }], name: 'Seven-deuce offsuit' };
}

export function buildPlayerWrap(
  y: WrappedYear,
  key: string,
  style: PlayerStyleStats[] = [],
  luck: LuckLeaderboardEntry[] = [],
): PlayerWrap | null {
  const py = y.players.get(normName(key));
  if (!py) return null;
  const all = [...y.players.values()];
  const regular = y.regulars.includes(py.key);
  const styleOf = (k: string) => style.find((s) => normName(s.playerName) === k);
  const luckOf = (k: string) => luck.find((l) => normName(l.playerName) === k);

  // Rank among regulars (or among everyone with a result, for a guest).
  const pool = (regular ? y.regulars.map((k) => y.players.get(k)!) : all.filter((p) => p.results.length))
    .slice()
    .sort((a, b) => b.totalPnl - a.totalPnl);
  if (!regular && py.results.length && !pool.includes(py)) pool.push(py);
  const rankIdx = pool.findIndex((p) => p.key === py.key);
  const rank = py.results.length ? rankIdx + 1 : null;

  const byNights = [...all].sort((a, b) => b.nights.length - a.nights.length);
  const attendanceRank = byNights.findIndex((p) => p.nights.length === py.nights.length) + 1;
  const byRebuys = [...all].sort((a, b) => b.rebuys - a.rebuys);
  const rebuyRank = byRebuys.findIndex((p) => p.rebuys === py.rebuys) + 1;

  const dayCount = new Array(7).fill(0);
  py.nights.forEach((n) => { dayCount[new Date(`${n.date}T12:00:00Z`).getUTCDay()] += 1; });
  const favDay = dayCount.some((c) => c > 1) ? DAYS[dayCount.indexOf(Math.max(...dayCount))] : null;

  const sorted = [...py.results].sort((a, b) => (a.pnl as number) - (b.pnl as number));
  const worst = sorted[0] && (sorted[0].pnl as number) < 0 ? sorted[0] : null;
  const best = sorted.at(-1) && (sorted.at(-1)!.pnl as number) > 0 ? sorted.at(-1)! : null;

  const months = new Map<string, number>();
  py.results.forEach((n) => months.set(n.date.slice(0, 7), (months.get(n.date.slice(0, 7)) ?? 0) + (n.pnl as number)));
  const monthRows = [...months.entries()].sort((a, b) => b[1] - a[1]);
  const bestMonth = monthRows.length >= 2 && monthRows[0][1] > 0 ? { name: monthName(monthRows[0][0]), pnl: monthRows[0][1] } : null;
  const lastM = monthRows.at(-1);
  const worstMonth = monthRows.length >= 2 && lastM && lastM[1] < 0 ? { name: monthName(lastM[0]), pnl: lastM[1] } : null;

  // Bad beat: a quotable stack note, preferring hand-against-hand ones
  // ("KK v AA"), then the worst night it happened on.
  const beats = py.results
    .flatMap((n) => n.stackNotes.filter(quotableNote).map((note) => ({ note, date: n.date, pnl: n.pnl as number, duel: isHandDuel(note) })))
    .sort((a, b) => Number(b.duel) - Number(a.duel) || a.pnl - b.pnl);
  const badBeat = beats[0] ? { note: beats[0].note, date: beats[0].date } : null;

  const l = luckOf(py.key);
  const luckOut = l && l.allInHands >= 3
    ? { delta: l.luckDelta, hands: l.allInHands, actual: l.actualOnAllIns, expected: l.expectedOnAllIns } : null;

  const out = y.flows.get(py.key);
  const nem = out ? [...out.entries()].sort((a, b) => b[1] - a[1])[0] : undefined;
  const myNights = new Set(py.results.map((n) => n.sessionId));
  const shared = (k: string) => y.players.get(k)!.results.filter((n) => myNights.has(n.sessionId)).length;
  let atm: { name: string; amount: number; shared: number } | null = null;
  for (const [loser, m] of y.flows) {
    const amt = m.get(py.key) ?? 0;
    if (loser !== py.key && amt > (atm?.amount ?? 0)) atm = { name: y.players.get(loser)!.name, amount: amt, shared: shared(loser) };
  }

  // Archetype, from where the player sits among the regulars.
  const regs = y.regulars.map((k) => y.players.get(k)!);
  const feats = new Map(regs.map((p) => [p.key, features(p, styleOf(p.key), luckOf(p.key))]));
  const mine = feats.get(py.key) ?? features(py, styleOf(py.key), l);
  const pct: Pct = (f) => {
    const v = mine[f];
    if (v == null) return null;
    const vals = [...feats.values()].map((x) => x[f]).filter((x): x is number => x != null);
    if (!feats.has(py.key)) vals.push(v);
    return vals.length >= 3 ? percentile(v, vals) : null;
  };
  let id: ArchetypeId = 'cameo';
  if (regular && py.results.length >= Math.min(y.regularMin, 3)) {
    const scores = archetypeScores(mine, pct);
    id = (Object.entries(scores) as [ArchetypeId, number][]).sort((a, b) => b[1] - a[1])[0][0];
  }
  const a = ARCHETYPES[id];

  const s = styleOf(py.key);
  let styleTag: string | null = null;
  if (s && s.handsDealt >= 250) {
    const withHands = regs.map((p) => styleOf(p.key)).filter((x): x is PlayerStyleStats => !!x && x.handsDealt >= 250);
    if (withHands.length >= 3) {
      const med = (xs: number[]) => xs.sort((p, q) => p - q)[Math.floor(xs.length / 2)];
      const loose = s.vpip >= med(withHands.map((x) => x.vpip));
      const aggr = s.pfr / Math.max(s.vpip, 0.01) >= med(withHands.map((x) => x.pfr / Math.max(x.vpip, 0.01)));
      styleTag = `${loose ? 'Loose' : 'Tight'}-${aggr ? 'aggressive' : 'passive'} over ${s.handsDealt.toLocaleString('en-NZ')} online hands`;
    }
  }

  const trait = (label: string, v: number | null, low: string, high: string) =>
    v == null ? null : { label, value: v, low, high };
  // With online hand data these describe how you play; without it, the
  // live-only stand-ins get labels that say what they actually measure.
  const vpipPct = pct('vpip'), pfrPct = pct('pfr');
  const traits = [
    vpipPct != null ? trait('Hands played', vpipPct, 'Picky', 'Any two') : trait('Reloads', pct('rebuysPerNight'), 'Rare', 'Constant'),
    pfrPct != null
      ? trait('Aggression', (pfrPct + (pct('af') ?? pfrPct)) / 2, 'Calls', 'Raises')
      : trait('Stakes', pct('buyInPerNight'), 'Small', 'Big'),
    trait('Swings', pct('swing'), 'Steady', 'Wild'),
    trait('Commitment', pct('nights'), 'Cameo', 'Lives here'),
  ].filter((t): t is NonNullable<typeof t> => t != null);

  const { hole, name: holeName } = holeCards(rank != null ? (rank - 1) / Math.max(1, pool.length - 1) : 1, py.totalPnl);

  return {
    name: py.name,
    key: py.key,
    year: y.year,
    regular,
    totalPnl: py.totalPnl,
    rank,
    rankOf: pool.length,
    wins: py.wins,
    losses: py.losses,
    nightsWithResult: py.results.length,
    roi: py.totalBuyIn > 0 && py.results.length ? py.totalPnl / py.totalBuyIn : null,
    hotStreak: longestStreak(py.results),
    nights: py.nights.length,
    tribeSessions: y.sessions.length,
    attendanceRank,
    attendanceTopPct: Math.max(1, Math.ceil((attendanceRank / all.length) * 100)),
    favouriteDay: favDay,
    hours: py.hours,
    live: py.live,
    online: py.online,
    attendance: y.sessions.map((sess) => py.nights.some((n) => n.sessionId === sess.id)),
    months: Array.from({ length: 12 }, (_, i) => {
      const v = months.get(`${y.year}-${String(i + 1).padStart(2, '0')}`);
      return v == null ? null : round2(v);
    }),
    cumulative: py.results.reduce<number[]>((acc, n) => [...acc, round2((acc.at(-1) ?? 0) + (n.pnl as number))], []),
    bestNight: best,
    worstNight: worst,
    bestMonth,
    worstMonth,
    rebuys: py.rebuys,
    stacked: py.stacked,
    topUps: py.topUps,
    rebuyRank,
    badBeat,
    luck: luckOut,
    nemesis: nem && nem[1] >= 1 ? { name: y.players.get(nem[0])!.name, amount: nem[1], shared: shared(nem[0]) } : null,
    atm: atm && atm.amount >= 1 ? atm : null,
    archetype: { id, ...a, prediction: capitalise(a.prediction(py)) },
    styleTag,
    traits,
    handsLogged: s?.handsDealt ?? 0,
    hole,
    holeName,
  };
}

/** Everyone who played this year, most nights first, for the seat picker. */
export function seatList(y: WrappedYear): { key: string; name: string; nights: number }[] {
  return [...y.players.values()]
    .sort((a, b) => b.nights.length - a.nights.length || a.name.localeCompare(b.name))
    .map((p) => ({ key: p.key, name: p.name, nights: p.nights.length }));
}
