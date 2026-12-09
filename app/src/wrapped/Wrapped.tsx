import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSessions } from '../hooks/useStorage';
import { fetchLuckLeaderboard, fetchPlayerStats, type LuckLeaderboardEntry, type PlayerStyleStats } from '../api';
import { buildPlayerWrap, buildYear, seatList, signed, WRAPPED_YEAR, type PlayerWrap, type WrappedYear } from './compute';
import { CardFace, FaceContent, MiniFace } from './faces';
import { BOARD, holeSpecs, ordinal, type CardSpec } from './cards';
import { initialMotion, MotionContext, saveMotion, useMotion } from './motion';
import './wrapped.css';

const SEAT_KEY = 'tribe-wrapped-seat';
const SCREENS = ['deal', 'flop1', 'flop2', 'flop3', 'turn', 'river', 'hole1', 'hole2', 'final'] as const;
type Screen = (typeof SCREENS)[number];

const readSeat = () => { try { return localStorage.getItem(SEAT_KEY); } catch { return null; } };
const saveSeat = (k: string) => { try { localStorage.setItem(SEAT_KEY, k); } catch { /* private mode */ } };

/* ------------------------------------------------------------------ */
/* Backdrop: drifting contour rings in the current card's colour       */
/* ------------------------------------------------------------------ */

function ringPath(r: number, seed: number) {
  const pts: string[] = [];
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    const wob = 1 + 0.07 * Math.sin(a * 3 + seed) + 0.04 * Math.sin(a * 5 - seed * 1.7) + 0.025 * Math.sin(a * 8 + seed * 0.6);
    pts.push(`${(500 + Math.cos(a) * r * wob).toFixed(1)},${(500 + Math.sin(a) * r * wob).toFixed(1)}`);
  }
  return `M${pts.join('L')}Z`;
}
const RINGS = Array.from({ length: 13 }, (_, i) => ringPath(70 + i * 33, i * 0.9));

export function Backdrop() {
  return (
    <div className="tw-backdrop" aria-hidden="true">
      <svg className="tw-contours" viewBox="0 0 1000 1000">
        {RINGS.map((d, i) => <path key={i} d={d} style={{ animationDelay: `${-i * 0.6}s` }} />)}
      </svg>
      <div className="tw-grain" />
      <div className="tw-vignette" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function Wrapped() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { sessions, isLoading, error } = useSessions();
  const [style, setStyle] = useState<PlayerStyleStats[]>([]);
  const [luck, setLuck] = useState<LuckLeaderboardEntry[]>([]);

  useEffect(() => {
    let live = true;
    fetchPlayerStats().then((r) => live && setStyle(r)).catch(() => {});
    fetchLuckLeaderboard().then((r) => live && setLuck(r)).catch(() => {});
    return () => { live = false; };
  }, []);

  const [motion, setMotion] = useState(initialMotion);
  const toggleMotion = () => setMotion((m) => { saveMotion(!m); return !m; });

  const year = useMemo(() => (sessions.length ? buildYear(sessions, luck) : null), [sessions, luck]);
  const seat = params.get('p');
  const wrap = useMemo(() => (year && seat ? buildPlayerWrap(year, seat, style, luck) : null), [year, seat, style, luck]);

  const choose = (key: string | null) => {
    if (key) saveSeat(key);
    setParams(key ? { p: key } : {}, { replace: !key });
  };

  return (
    <MotionContext.Provider value={motion}>
    <div className={`tw ${motion ? '' : 'is-still'}`} style={{ '--tw-accent': '#d4ff3a' } as CSSProperties}>
      <Backdrop />
      {!year ? (
        <div className="tw-msg">
          {error ? (
            <div>
              <p>Couldn’t load the year’s sessions: {error}</p>
              <button className="tw-btn is-main" style={{ padding: '0 24px' }} onClick={() => window.location.reload()}>Try again</button>
            </div>
          ) : (
            <p>{isLoading || !sessions.length ? 'Shuffling the deck…' : 'No sessions yet.'}</p>
          )}
        </div>
      ) : wrap ? (
        <Story key={wrap.key} w={wrap} year={year} onClose={() => navigate('/')} onSwitch={() => choose(null)} onMotion={toggleMotion} />
      ) : (
        <SeatPicker year={year} onPick={choose} onClose={() => navigate('/')} onMotion={toggleMotion} />
      )}
    </div>
    </MotionContext.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Seat picker                                                         */
/* ------------------------------------------------------------------ */

/* The in-page animations switch. */
function MotionToggle({ onToggle }: { onToggle: () => void }) {
  const on = useMotion();
  return (
    <button type="button" className={`tw-motion ${on ? '' : 'is-off'}`} aria-pressed={on} onClick={onToggle}>
      <i aria-hidden="true" />{on ? 'Animations on' : 'Animations are off. Turn them on'}
    </button>
  );
}

const CHIP_COLOURS = ['#c8102e', '#1f6fd1', '#0f7a46', '#1b0a12', '#7a3fd1', '#e07a12'];

function SeatPicker({ year, onPick, onClose, onMotion }: { year: WrappedYear; onPick: (k: string) => void; onClose: () => void; onMotion: () => void }) {
  const [q, setQ] = useState('');
  const seats = seatList(year);
  const remembered = readSeat();
  const known = seats.find((s) => s.key === remembered);
  const shown = seats.filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase()));

  if (!seats.length) {
    return (
      <div className="tw-msg">
        <p>No {WRAPPED_YEAR} games on the books yet. Come back once the tribe has played.</p>
        <button className="tw-btn" style={{ padding: '0 24px' }} onClick={onClose}>Back to the tracker</button>
      </div>
    );
  }

  return (
    <div className="tw-pick">
      <div className="tw-pick-col">
        <div className="tw-top">
          <span className="tw-wordmark">Tribe <b>Wrapped</b></span>
          <button className="tw-iconbtn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <h1 className="tw-mast"><span>Your</span><span>hand</span><span className="is-year">{WRAPPED_YEAR}</span></h1>
        <p className="tw-sub">
          {year.tribe.sessions} nights, {year.tribe.players} players, one hand each. Seven cards, dealt from everything the tracker saw this year.
        </p>
        <MotionToggle onToggle={onMotion} />

        <h2>Who’s sitting down?</h2>
        <p className="tw-sub">Pick your name to get dealt in.</p>
        {known && (
          <button className="tw-resume" onClick={() => onPick(known.key)}>
            <span>Deal me back in</span><b>{known.name}</b>
          </button>
        )}
        {seats.length > 12 && (
          <input className="tw-search" placeholder="Find your name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find your name" />
        )}
        <div className="tw-seats">
          {shown.map((s, i) => (
            <button key={s.key} className="tw-seat" onClick={() => onPick(s.key)}>
              <span className="tw-chip" style={{ '--c': CHIP_COLOURS[i % CHIP_COLOURS.length] } as CSSProperties} />
              <span><b>{s.name}</b><small>{s.nights} {s.nights === 1 ? 'night' : 'nights'}</small></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The story: deal, flop, turn, river, showdown                        */
/* ------------------------------------------------------------------ */

function Story({ w, year, onClose, onSwitch, onMotion }: { w: PlayerWrap; year: WrappedYear; onClose: () => void; onSwitch: () => void; onMotion: () => void }) {
  const [idx, setIdx] = useState(0);
  const [dealt, setDealt] = useState(false);
  const motion = useMotion();
  const screen: Screen = SCREENS[idx];
  const holes = useMemo(() => holeSpecs(w), [w]);
  const specs: Record<string, CardSpec> = useMemo(
    () => Object.fromEntries([...BOARD, ...holes].map((c) => [c.id, c])), [holes]);
  const spec = specs[screen] as CardSpec | undefined;

  const slots = useRef<Record<string, HTMLDivElement | null>>({});
  const go = useCallback((d: number) => {
    setIdx((i) => Math.min(SCREENS.length - 1, Math.max(0, i + d)));
    setDealt(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); go(1); }
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  const order: string[] = [...SCREENS];
  const revealed = (id: string) => order.indexOf(id) < idx;
  const accent = spec?.face ?? (screen === 'final' ? '#f0c060' : '#d4ff3a');
  const showBacks = dealt || idx > 0;

  const slot = (c: CardSpec) => (
    <div key={c.id} ref={(el) => { slots.current[c.id] = el; }}
      className={`tw-slot ${screen === c.id ? 'is-out' : ''}`}>
      {revealed(c.id) ? <MiniFace spec={c} /> : showBacks && screen !== c.id ? <div className="tw-mini tw-back" /> : null}
    </div>
  );

  return (
    <div className="tw-col" style={{ '--tw-accent': accent } as CSSProperties}>
      <div className="tw-progress" aria-hidden="true">
        {SCREENS.map((s, i) => (
          <div key={s} className={`tw-seg ${i < idx ? 'is-past' : i === idx ? 'is-now' : ''}`}><i key={i === idx ? idx : undefined} /></div>
        ))}
      </div>
      <div className="tw-top">
        <span className="tw-wordmark">{w.name}’s <b>{WRAPPED_YEAR}</b></span>
        <button className="tw-iconbtn" onClick={onClose} aria-label="Close">✕</button>
      </div>

      <div className="tw-board" aria-label="The board">{BOARD.map(slot)}</div>

      <div className="tw-stage">
        {screen === 'deal' && (
          <Deal key={String(motion)} w={w} slots={slots} skip={dealt} onDealt={() => setDealt(true)}
            toggle={<MotionToggle onToggle={() => { setDealt(false); onMotion(); }} />} />
        )}
        {spec && <Featured key={spec.id} spec={spec} slots={slots} w={w} year={year} />}
        {screen === 'final' && <Final w={w} year={year} onReplay={() => { setIdx(0); setDealt(false); }} onSwitch={onSwitch} onClose={onClose} />}
        {screen !== 'final' && (
          <>
            <button className="tw-tap is-prev" aria-label="Previous card" onClick={() => go(-1)} />
            <button className="tw-tap is-next" aria-label="Next card" onClick={() => go(1)} />
          </>
        )}
      </div>

      {screen !== 'final' && (
        <>
          <p className="tw-caption" aria-live="polite">
            {spec ? spec.street : <span className="tw-hint">Tap to flip the flop</span>}
          </p>
          <div className="tw-hole" aria-label="Your hole cards">{holes.map(slot)}</div>
        </>
      )}

      <button className="tw-arrow is-prev" onClick={() => go(-1)} disabled={idx === 0} aria-label="Previous">‹</button>
      <button className="tw-arrow is-next" onClick={() => go(1)} disabled={idx === SCREENS.length - 1} aria-label="Next">›</button>
    </div>
  );
}

/* The featured card travels out of its slot, flips, then its face fills in. */
function Featured({ spec, slots, w, year }: { spec: CardSpec; slots: React.RefObject<Record<string, HTMLDivElement | null>>; w: PlayerWrap; year: WrappedYear }) {
  const travel = useRef<HTMLDivElement>(null);
  const flip = useRef<HTMLDivElement>(null);
  const tilt = useRef<HTMLDivElement>(null);
  const motion = useMotion();

  useLayoutEffect(() => {
    const el = travel.current, fl = flip.current;
    if (!el || !fl || !motion) return;
    const to = el.getBoundingClientRect();
    const from = slots.current?.[spec.id]?.getBoundingClientRect();
    const start = from && from.width
      ? `translate(${from.left + from.width / 2 - (to.left + to.width / 2)}px, ${from.top + from.height / 2 - (to.top + to.height / 2)}px) scale(${from.width / to.width})`
      : 'translateY(40px) scale(0.9)';
    const a = el.animate([{ transform: start }, { transform: 'none' }], { duration: 700, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' });
    const b = fl.animate(
      // Easing per segment: hold face down while it travels, flip, then settle.
      [{ transform: 'rotateY(180deg)' },
       { transform: 'rotateY(180deg)', offset: 0.4, easing: 'cubic-bezier(.3,.7,.3,1)' },
       { transform: 'rotateY(-8deg)', offset: 0.85, easing: 'ease-in-out' },
       { transform: 'rotateY(0deg)' }],
      { duration: 1150, fill: 'backwards' });
    return () => { a.cancel(); b.cancel(); };
  }, [slots, spec.id, motion]);

  // Mouse tilt. Listens on the window because the tap zones sit above the card.
  useEffect(() => {
    if (!motion) return;
    const onMove = (e: PointerEvent) => {
      const t = tilt.current, fl = flip.current;
      if (e.pointerType !== 'mouse' || !t || !fl) return;
      const r = t.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      fl.style.transform = Math.abs(x) > 0.5 || Math.abs(y) > 0.5 ? '' : `rotateY(${x * 10}deg) rotateX(${-y * 8}deg)`;
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [motion]);

  return (
    <div className="tw-tilt" ref={tilt}>
      <div className="tw-travel" ref={travel}>
        <div className="tw-flip" ref={flip}>
          <CardFace spec={spec} className={spec.id === 'hole2' ? 'tw-foil' : ''}>
            <FaceContent id={spec.id} w={w} tribe={year.tribe} />
          </CardFace>
          <div className="tw-side tw-back" />
        </div>
      </div>
    </div>
  );
}

/* The opening: shuffle, then seven cards fly to the board and your hand. */
function Deal({ w, slots, skip, onDealt, toggle }: {
  w: PlayerWrap; slots: React.RefObject<Record<string, HTMLDivElement | null>>; skip: boolean; onDealt: () => void; toggle: React.ReactNode;
}) {
  const deck = useRef<HTMLDivElement>(null);
  const motion = useMotion();
  // Coming back to this screen after the deal shows the deck at rest: no reshuffle.
  const [phase, setPhase] = useState<'shuffle' | 'deal' | 'done'>(() => (motion && !skip ? 'shuffle' : 'done'));
  const flyers = useRef<(HTMLDivElement | null)[]>([]);
  const order = ['hole1', 'flop1', 'hole2', 'flop2', 'flop3', 'turn', 'river'];

  useEffect(() => {
    if (phase === 'done') { onDealt(); return; }
    if (phase === 'shuffle') {
      const t = setTimeout(() => setPhase('deal'), 1650);
      return () => clearTimeout(t);
    }
    const from = deck.current?.getBoundingClientRect();
    if (!from) return;
    const anims = order.map((id, i) => {
      const el = flyers.current[i];
      const to = slots.current?.[id]?.getBoundingClientRect();
      if (!el || !to) return null;
      el.style.left = `${from.left}px`; el.style.top = `${from.top}px`;
      el.style.width = `${from.width}px`; el.style.height = `${from.height}px`;
      el.style.transformOrigin = '0 0';
      const dx = to.left - from.left, dy = to.top - from.top, s = to.width / from.width;
      const spin = id.startsWith('hole') ? (id === 'hole1' ? -7 : 7) : 0;
      return el.animate(
        [{ transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
         { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(${spin + 360}deg)`, opacity: 1 }],
        { duration: 560, delay: i * 120, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
    });
    const last = anims.filter(Boolean).at(-1);
    let cancelled = false;
    if (last) last.finished.then(() => { if (!cancelled) setPhase('done'); }).catch(() => {});
    else setPhase('done');
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  return (
    <div className="tw-deal">
      <div className={`tw-deck ${phase === 'shuffle' ? 'is-shuffling' : ''}`} ref={deck}>
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="tw-back" style={{ '--i': i, translate: `0 ${-i * 1.2}px` } as CSSProperties} />
        ))}
      </div>
      {phase === 'deal' && order.map((id, i) => (
        <div key={id} ref={(el) => { flyers.current[i] = el; }} className="tw-flyer tw-back" />
      ))}
      <h2>{w.name},<em>you’re dealt in.</em></h2>
      <p>
        Five cards on the board, two in your hand. The board shows how your year went; your hole cards stay face down until showdown.
      </p>
      {toggle}
    </div>
  );
}

/* Showdown: the whole hand, face up. */
function Final({ w, year, onReplay, onSwitch, onClose }: { w: PlayerWrap; year: WrappedYear; onReplay: () => void; onSwitch: () => void; onClose: () => void }) {
  const [h1, h2] = holeSpecs(w);
  const recap = [
    { spec: BOARD[0], big: String(w.nights), small: 'nights' },
    { spec: BOARD[1], big: w.bestMonth?.name.slice(0, 3) ?? '—', small: 'best month' },
    { spec: BOARD[2], big: String(w.rebuys), small: 'rebuys' },
    { spec: BOARD[3], big: w.nemesis?.name.split(' ')[0] ?? '—', small: 'nemesis' },
    { spec: BOARD[4], big: String(year.tribe.sessions), small: 'tribe nights' },
  ];
  const red = (s: string) => s === '♥' || s === '♦';
  return (
    <div className="tw-final">
      <h2><small>{w.name}’s {WRAPPED_YEAR}</small>{w.archetype.title}</h2>
      <div className="tw-fan">
        <div className="tw-fancard" style={{ '--face': h1.face } as CSSProperties}>
          <span className={`tw-corner ${red(h1.suit) ? 'tw-loss' : ''}`}>{h1.rank}<br />{h1.suit}</span>
          <b className={w.totalPnl >= 0 ? 'tw-win' : 'tw-loss'}>{signed(w.totalPnl)}</b>
          <small>{w.rank != null ? `${ordinal(w.rank)} of ${w.rankOf}` : 'bottom line'}</small>
        </div>
        <div className="tw-fancard tw-foil" style={{ '--face': h2.face } as CSSProperties}>
          <span className={`tw-corner ${red(h2.suit) ? 'tw-loss' : ''}`}>{h2.rank}<br />{h2.suit}</span>
          <b>{w.archetype.pro}</b>
          <small>plays like</small>
        </div>
      </div>
      <p className="tw-handname">You were holding {w.holeName.toLowerCase()}.</p>
      <div className="tw-recap">
        {recap.map((r, i) => (
          <div key={r.spec.id} style={{ '--face': r.spec.face, '--d': i } as CSSProperties}>
            <b>{r.big}</b><small>{r.small}</small>
          </div>
        ))}
      </div>
      <p className="tw-predict"><b>2027 prediction.</b> {w.archetype.prediction}</p>
      <div className="tw-actions">
        <button className="tw-btn is-main" onClick={onReplay}>Replay my hand</button>
        <button className="tw-btn" onClick={onSwitch}>See someone else’s hand</button>
        <button className="tw-btn" onClick={onClose}>Back to the tracker</button>
      </div>
    </div>
  );
}
