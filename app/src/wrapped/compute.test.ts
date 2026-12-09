import { describe, it, expect } from 'vitest';
import type { Session, Player } from '../types';
import {
  buildPlayers, buildYear, buildPlayerWrap, moneyFlows, sessionHours, longestStreak,
  quotableNote, isHandDuel, percentile, formatEndMinutes, yearSessions, type Night,
} from './compute';

let n = 0;
function player(name: string, buyIns: number[], cashOut: number | null, opts: Partial<Player> = {}, t0 = Date.parse('2026-03-01T06:00:00Z')): Player {
  return {
    id: `p${++n}`, name, paymentMethod: 'cash',
    buyIns: buyIns.map((amount, i) => ({
      id: `b${++n}`, amount, method: 'cash', timestamp: new Date(t0 + i * 3_600_000).toISOString(), notes: '',
      isRebuy: i > 0 ? 1 : 0, rebuyType: i > 0 ? 'stacked' : null, stackedHand: null,
    })),
    cashOut: cashOut == null ? null : { amount: cashOut, timestamp: t0 + 4 * 3_600_000 },
    ...opts,
  };
}
function session(date: string, players: Player[], extra: Partial<Session> = {}): Session {
  return {
    id: `s${++n}`, createdAt: 0, updatedAt: 0, date, status: 'completed', players, bankPlayerId: null,
    notes: '', gameType: 'in-person', discordThreadId: null, settledAt: null, settledBy: null,
    rakeAmount: 0, rakeHolder: null, creditLimit: 500, creditCollector: null, ...extra,
  };
}

describe('wrapped compute', () => {
  it('only counts completed sessions from the year', () => {
    const s = [
      session('2025-12-31', [player('A', [100], 100)]),
      session('2026-01-02', [player('A', [100], 100)]),
      session('2026-01-03', [player('A', [100], 100)], { status: 'active' }),
    ];
    expect(yearSessions(s).map((x) => x.date)).toEqual(['2026-01-02']);
  });

  it('merges names case-insensitively, folds duplicates in a night and drops the rake', () => {
    const players = buildPlayers([
      session('2026-02-01', [player('ivan', [100], 50), player('Ivan', [50], 150), player('Rake', [0], 20)]),
      session('2026-02-02', [player('Ivan', [100], 300)]),
    ]);
    expect([...players.keys()]).toEqual(['ivan']);
    const ivan = players.get('ivan')!;
    expect(ivan.name).toBe('Ivan');
    expect(ivan.nights).toHaveLength(2);
    expect(ivan.nights[0].pnl).toBe(50);       // (50 + 150) − (100 + 50)
    expect(ivan.totalPnl).toBe(250);
  });

  it('treats a missing cash-out as no result, not a loss', () => {
    const players = buildPlayers([session('2026-02-01', [player('A', [100], null), player('B', [100], 100)])]);
    const a = players.get('a')!;
    expect(a.nights[0].pnl).toBeNull();
    expect(a.results).toHaveLength(0);
    expect(a.losses).toBe(0);
  });

  it('splits each loss across the night’s winners in proportion', () => {
    const flows = moneyFlows([session('2026-02-01', [
      player('L', [300], 0), player('W1', [100], 300), player('W2', [100], 200),
    ])]);
    expect(flows.get('l')!.get('w1')).toBeCloseTo(200);
    expect(flows.get('l')!.get('w2')).toBeCloseTo(100);
  });

  it('only trusts live session lengths between 1 and 12 hours', () => {
    expect(sessionHours(session('2026-02-01', [player('A', [100, 50], 0)]))).toBeCloseTo(4);
    expect(sessionHours(session('2026-02-01', [player('A', [100], 0)], { gameType: 'online' }))).toBeNull();
    const longAgo = player('A', [100], 0, {}, Date.parse('2026-01-01T00:00:00Z'));
    longAgo.cashOut = { amount: 0, timestamp: Date.parse('2026-01-05T00:00:00Z') };
    expect(sessionHours(session('2026-02-01', [longAgo]))).toBeNull();
  });

  it('finds the longest run of winning nights', () => {
    const r = (pnl: number) => ({ pnl } as Night);
    expect(longestStreak([r(5), r(10), r(-1), r(1), r(2), r(3), r(0), r(4)])).toBe(3);
    expect(longestStreak([])).toBe(0);
  });

  it('quotes only stack notes that name a hand', () => {
    expect(quotableNote('KK v 76s')).toBe(true);
    expect(quotableNote('Vs jordan qq')).toBe(true);
    expect(quotableNote('First hand')).toBe(false);
    expect(quotableNote('x')).toBe(false);
  });

  it('spots hand-against-hand notes for the bad beat', () => {
    expect(isHandDuel('KK v 76s')).toBe(true);
    expect(isHandDuel('set < flush')).toBe(true);
    expect(isHandDuel('Bomb pot')).toBe(false);
    expect(isHandDuel('PLO')).toBe(false);
  });

  it('ranks percentiles from 0 to 1', () => {
    expect(percentile(1, [1, 2, 3])).toBe(0);
    expect(percentile(3, [1, 2, 3])).toBe(1);
    expect(percentile(2, [1, 2, 3])).toBe(0.5);
  });

  it('formats finishing times after midnight', () => {
    expect(formatEndMinutes(0)).toBe('12:00pm');
    expect(formatEndMinutes(11 * 60)).toBe('11:00pm');
    expect(formatEndMinutes(14 * 60 + 47)).toBe('2:47am');
  });

  it('builds a full hand for a regular and a guest without gaps', () => {
    const sessions: Session[] = [];
    const names = ['Ann', 'Bob', 'Cat', 'Dan'];
    for (let d = 1; d <= 8; d++) {
      const date = `2026-${String(d).padStart(2, '0')}-10`;
      sessions.push(session(date, names.map((nm, i) => player(nm, [100], 100 + ((i + d) % 4 - 1.5) * 40))));
    }
    sessions.push(session('2026-09-10', [player('Ann', [100], 200), player('Guest', [100], 0)]));
    const y = buildYear(sessions);
    const ann = buildPlayerWrap(y, 'ann')!;
    expect(ann.regular).toBe(true);
    expect(ann.rank).toBeGreaterThan(0);
    expect(ann.archetype.title).toBeTruthy();
    expect(ann.traits.length).toBeGreaterThan(0);
    const guest = buildPlayerWrap(y, 'Guest')!;
    expect(guest.regular).toBe(false);
    expect(guest.archetype.id).toBe('cameo');
    expect(guest.hole[0].rank).toBe('7');
    expect(JSON.stringify([ann, guest])).not.toMatch(/NaN|Infinity/);
    expect(buildPlayerWrap(y, 'nobody')).toBeNull();
  });
});
