import type { PlayerWrap } from './compute';

/* ------------------------------------------------------------------ */
/* The seven cards of the hand                                         */
/* ------------------------------------------------------------------ */

export type CardId = 'flop1' | 'flop2' | 'flop3' | 'turn' | 'river' | 'hole1' | 'hole2';

export interface CardSpec { id: CardId; face: string; rank: string; suit: string; street: string }

export const BOARD: CardSpec[] = [
  { id: 'flop1', face: '#d4ff3a', rank: 'K', suit: '♠', street: 'The flop, first card' },
  { id: 'flop2', face: '#ff5fae', rank: 'Q', suit: '♥', street: 'The flop, second card' },
  { id: 'flop3', face: '#47e4ff', rank: 'J', suit: '♦', street: 'The flop, third card' },
  { id: 'turn', face: '#ffd23f', rank: '10', suit: '♣', street: 'The turn' },
  { id: 'river', face: '#b49bff', rank: '9', suit: '♠', street: 'The river' },
];

export function holeSpecs(w: PlayerWrap): CardSpec[] {
  return [
    { id: 'hole1', face: '#f7f0e1', rank: w.hole[0].rank, suit: w.hole[0].suit, street: 'Showdown: your first hole card' },
    { id: 'hole2', face: '#f0c060', rank: w.hole[1].rank, suit: w.hole[1].suit, street: 'Showdown: your second hole card' },
  ];
}

export function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

