import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { money, signed, shortDate, type PlayerWrap, type TribeStats } from './compute';
import { ordinal, type CardId, type CardSpec } from './cards';
import { useMotion } from './motion';

const isRed = (suit: string) => suit === '♥' || suit === '♦';

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

/** A number that counts up once the card has flipped. Writes to the DOM
 *  directly so a 60fps tween never re-renders React. */
export function Count({ value, format, delay = 1000, duration = 1400 }: {
  value: number; format: (n: number) => string; delay?: number; duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const motion = useMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!motion) { el.textContent = format(value); return; }
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 4);
      el.textContent = format(value * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    el.textContent = format(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, format, delay, duration, motion]);
  return <span ref={ref}>{format(motion ? 0 : value)}</span>;
}

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-NZ');
const fmtSigned = (n: number) => signed(n);
const fmtMoney = (n: number) => money(n);

function In({ d, children, className = '', as: Tag = 'div' }: { d: number; children: ReactNode; className?: string; as?: 'div' | 'p' | 'h3' }) {
  return <Tag className={`tw-in ${className}`} style={{ '--d': d } as CSSProperties}>{children}</Tag>;
}

function Row({ d, label, value, note, tone }: { d: number; label: string; value: ReactNode; note?: string; tone?: 'win' | 'loss' }) {
  return (
    <In d={d} className="tw-row">
      <span>{label}</span>
      <b className={tone ? `tw-${tone}` : ''}>{value}{note && <small>{note}</small>}</b>
    </In>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ------------------------------------------------------------------ */
/* Card frame                                                          */
/* ------------------------------------------------------------------ */

/* Shrinks a card's content to fit when it would spill past the bottom. Sizes
 * are in container units, so content keeps its proportions, but how tall it
 * gets depends on the player's data and on the card's shape (a short 5:7 card
 * on desktop holds less than a tall phone card). The body is laid out wider
 * (so text wraps less) and scaled back down, ending exactly the card's size. */
function useFitHeight() {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = body.current;
    const face = el?.parentElement;
    if (!el || !face) return;
    const reset = () => {
      Object.assign(el.style, { flex: '', width: '', height: '', transform: '', transformOrigin: '' });
    };
    const fit = () => {
      // No transitions while measuring: with animations off, every property
      // gets a 1ms transition, which would hide these temporary changes.
      el.style.transition = 'none';
      reset();
      const avail = el.clientHeight, w = el.clientWidth;
      if (!avail || !w) return;
      // Natural height at a given scale; offsetHeight ignores the entrance
      // transforms on the content.
      el.style.flex = 'none';
      const natural = (s: number) => { el.style.width = `${w / s}px`; return el.offsetHeight; };
      let s = 1;
      for (let i = 0; i < 4; i++) {
        const n = natural(s);
        if (n * s <= avail) break;
        s = avail / n;
      }
      s = Math.min(s, avail / natural(s));
      if (s >= 0.999) { reset(); return; }
      Object.assign(el.style, {
        width: `${w / s}px`, height: `${avail / s}px`,
        transform: `scale(${s})`, transformOrigin: '0 0',
      });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(face);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => ro.disconnect();
  }, []);
  return body;
}

export function CardFace({ spec, children, className = '' }: { spec: CardSpec; children: ReactNode; className?: string }) {
  const red = isRed(spec.suit) && (spec.id === 'hole1' || spec.id === 'hole2');
  const body = useFitHeight();
  return (
    <div className={`tw-side tw-face ${spec.id === 'hole1' ? 'is-ivory' : ''} ${className}`} style={{ '--face': spec.face } as CSSProperties}>
      <div className="tw-grainy" />
      {spec.id === 'hole1' && <div className={`tw-ivory-pip ${red ? 'tw-loss' : ''}`}>{spec.suit}</div>}
      <div className={`tw-index is-tl ${red ? 'tw-loss' : ''}`}>{spec.rank}<span>{spec.suit}</span></div>
      <div className={`tw-index is-br ${red ? 'tw-loss' : ''}`}>{spec.rank}<span>{spec.suit}</span></div>
      <div className="tw-body" ref={body}>{children}</div>
    </div>
  );
}

export function MiniFace({ spec }: { spec: CardSpec }) {
  const red = isRed(spec.suit) && (spec.id === 'hole1' || spec.id === 'hole2');
  return (
    <div className="tw-mini is-face" style={{ '--face': spec.face } as CSSProperties}>
      <span className={red ? 'tw-red' : ''}>{spec.rank}<br />{spec.suit}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Little charts                                                       */
/* ------------------------------------------------------------------ */

/** Every tribe night of the year as a dot; filled where you played. */
function Dots({ days }: { days: boolean[] }) {
  const cols = Math.min(18, Math.max(5, Math.ceil(Math.sqrt(days.length * 2.2))));
  return (
    <In d={4} className="tw-dots">
      <div className="tw-dotgrid" style={{ '--cols': cols } as CSSProperties} aria-hidden="true">
        {days.map((on, i) => <i key={i} className={on ? 'is-on' : ''} style={{ '--k': i } as CSSProperties} />)}
      </div>
      <small>Every tribe night of the year. Filled: you were there.</small>
    </In>
  );
}

/** Profit or loss per month, above or below the line. */
function MonthBars({ months }: { months: (number | null)[] }) {
  const up = Math.max(0, ...months.map((v) => v ?? 0));
  const down = Math.max(0, ...months.map((v) => -(v ?? 0)));
  const total = up + down || 1;
  const zero = up / total;                       // where the line sits, from the top
  return (
    <In d={3} className="tw-months">
      <div className="tw-monthgrid" style={{ '--zero': `${(zero * 100).toFixed(1)}%` } as CSSProperties} aria-hidden="true">
        {months.map((v, i) => (
          <div key={i}>
            {v != null && v !== 0 && (
              <span className={v > 0 ? 'is-up' : 'is-down'}
                style={{ '--h': `${Math.max(2, (Math.abs(v) / total) * 100)}%`, '--k': i } as CSSProperties} />
            )}
            <small>{'JFMAMJJASOND'[i]}</small>
          </div>
        ))}
      </div>
    </In>
  );
}

/** One chip per rebuy, stacked ten high: red when stacked, ink when topped up. */
function Chips({ stacked, topUps, other }: { stacked: number; topUps: number; other: number }) {
  const all = [...Array(stacked).fill('is-stacked'), ...Array(topUps).fill('is-top'), ...Array(other).fill('is-top')].slice(0, 90);
  const cols: string[][] = [];
  all.forEach((c, i) => { (cols[Math.floor(i / 10)] ??= []).push(c); });
  return (
    <In d={5} className="tw-chips">
      <div className="tw-chipstacks" aria-hidden="true">
        {cols.map((col, ci) => (
          <div key={ci}>
            {col.map((c, i) => <i key={i} className={c} style={{ '--k': ci * 10 + i, '--x': `${(((ci * 7 + i * 3) % 5) - 2) * 0.25}cqw` } as CSSProperties} />)}
          </div>
        ))}
      </div>
      <small><i className="is-stacked" /> stacked <i className="is-top" /> topped up</small>
    </In>
  );
}

/** Running total across the year. */
function Climb({ values, win }: { values: number[]; win: boolean }) {
  if (values.length < 2) return null;
  const pts = [0, ...values];
  const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts);
  const span = hi - lo || 1;
  const x = (i: number) => (i / (pts.length - 1)) * 100;
  const y = (v: number) => 38 - ((v - lo) / span) * 36;
  const line = pts.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ');
  return (
    <In d={3} className={`tw-climb ${win ? 'tw-win' : 'tw-loss'}`}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" className="tw-draw">
        <line x1="0" x2="100" y1={y(0)} y2={y(0)} className="tw-zero" />
        <polygon points={`0,${y(0)} ${line} 100,${y(0)}`} className="tw-area" />
        <polyline points={line} className="tw-line" />
      </svg>
      <small>Your running total, night by night</small>
    </In>
  );
}

/* ------------------------------------------------------------------ */
/* Faces                                                               */
/* ------------------------------------------------------------------ */

function ShowingUp({ w }: { w: PlayerWrap }) {
  const days = w.hours / 24;
  const badge = w.attendanceTopPct <= 40
    ? `Top ${w.attendanceTopPct}% of degens`
    : `${ordinal(w.attendanceRank)} for attendance`;
  return (
    <>
      <In d={0} as="p" className="tw-kicker">You showed up</In>
      <In d={1} as="h3" className="tw-huge"><Count value={w.nights} format={fmtInt} /></In>
      <In d={2} as="p" className="tw-lede">
        {w.nights === 1 ? 'night' : 'nights'} out of the tribe’s {w.tribeSessions}. {w.nights / Math.max(1, w.tribeSessions) >= 0.6 ? 'The chair knows your name.' : w.nights >= 10 ? 'A fixture at the felt.' : 'Every appearance counted.'}
      </In>
      <In d={3}><span className="tw-pill">{badge}</span></In>
      <Dots days={w.attendance} />
      <div className="tw-rows">
        {w.hours >= 1 && (
          <Row d={4} label="Hours at live tables" value={<Count value={w.hours} format={fmtInt} delay={1300} />}
            note={days >= 1 ? `That’s ${days.toFixed(1)} full days of poker` : undefined} />
        )}
        <Row d={5} label="Live and online" value={`${w.live} + ${w.online}`} note="live nights + online nights" />
        {w.favouriteDay && <Row d={6} label="Favourite night" value={`${w.favouriteDay}s`} />}
      </div>
    </>
  );
}

function HighsLows({ w }: { w: PlayerWrap }) {
  return (
    <>
      <In d={0} as="p" className="tw-kicker">Highs and lows</In>
      {w.bestMonth ? (
        <In d={1} as="h3" className="tw-huge is-sm">{w.bestMonth.name} was your era.</In>
      ) : (
        <In d={1} as="h3" className="tw-huge is-sm">{w.nightsWithResult <= 3 ? 'A short year. All highlights.' : 'Every month was a grind.'}</In>
      )}
      {w.bestMonth && (
        <In d={2} as="p" className="tw-lede">
          <span className="tw-win">{signed(w.bestMonth.pnl)}</span> that month.
          {w.worstMonth && <> {w.worstMonth.name}, though: <span className="tw-loss">{signed(w.worstMonth.pnl)}</span>.</>}
        </In>
      )}
      {w.months.filter((v) => v != null).length >= 2 && <MonthBars months={w.months} />}
      <div className="tw-rows">
        {w.bestNight && (
          <Row d={3} label="Best night" tone="win" value={<Count value={w.bestNight.pnl ?? 0} format={fmtSigned} delay={1250} />}
            note={nightNote(w.bestNight.date, w.bestNight.note)} />
        )}
        {w.worstNight && (
          <Row d={4} label="Worst night" tone="loss" value={<Count value={w.worstNight.pnl ?? 0} format={fmtSigned} delay={1350} />}
            note={nightNote(w.worstNight.date, w.worstNight.note)} />
        )}
        <Row d={5} label="Hot streak" value={plural(w.hotStreak, 'win')}
          note={w.hotStreak >= 5 ? 'in a row. Untouchable.' : w.hotStreak >= 2 ? 'in a row' : 'Streaks are overrated'} />
      </div>
    </>
  );
}

function Reloads({ w, tribe }: { w: PlayerWrap; tribe: TribeStats }) {
  const tribeRate = tribe.rebuys / Math.max(1, tribe.playerNights);
  const myRate = w.rebuys / Math.max(1, w.nights);
  const line = w.rebuys === 0
    ? 'Not a single rebuy. Discipline.'
    : w.rebuyRank <= 3 ? 'The bank thanks you. Personally.' : w.rebuys >= 20 ? 'The bank thanks you.' : 'Measured. Mostly.';
  return (
    <>
      <In d={0} as="p" className="tw-kicker">You reloaded</In>
      <In d={1} as="h3" className="tw-huge"><Count value={w.rebuys} format={fmtInt} /></In>
      <In d={2} as="p" className="tw-lede">{w.rebuys === 1 ? 'time' : 'times'}. {line}</In>
      {w.badBeat && (
        <>
          <In d={3} as="p" className="tw-quote">{w.badBeat.note}</In>
          <In d={4} as="p" className="tw-foot">Bad beat of the year, {shortDate(w.badBeat.date)}. Preserved forever.</In>
        </>
      )}
      {w.rebuys > 0 && <Chips stacked={w.stacked} topUps={w.topUps} other={w.rebuys - w.stacked - w.topUps} />}
      <div className="tw-rows">
        <Row d={5} label="Rebuys per night" value={myRate.toFixed(1)}
          note={`Tribe average ${tribeRate.toFixed(1)}. ${myRate > tribeRate * 1.25 ? 'Generous.' : myRate < tribeRate * 0.75 ? 'Frugal.' : 'Right on par.'}`} />
        {w.stacked + w.topUps > 0 && (
          <Row d={6} label="Stacked / topped up" value={`${w.stacked} / ${w.topUps}`} note={`${ordinal(w.rebuyRank)} most rebuys in the tribe`} />
        )}
        {w.luck && (
          <Row d={7} label="All-in luck" tone={w.luck.delta >= 0 ? 'win' : 'loss'} value={signed(w.luck.delta)}
            note={`vs expected, over ${plural(w.luck.hands, 'all-in')}. ${Math.abs(w.luck.delta) < 50 ? 'Dead on the maths.' : w.luck.delta > 0 ? 'Ran hot.' : 'The deck owes you.'}`} />
        )}
      </div>
    </>
  );
}

function Rivals({ w }: { w: PlayerWrap }) {
  return (
    <>
      <div className="tw-split">
        <div>
          <In d={0} as="p" className="tw-kicker">Your nemesis</In>
          {w.nemesis ? (
            <>
              <In d={1} as="h3" className="tw-title">{w.nemesis.name}</In>
              <In d={2} as="p" className="tw-lede">took about <b>{money(w.nemesis.amount)}</b> off you, across {plural(w.nemesis.shared, 'night')} at the same table.</In>
            </>
          ) : (
            <In d={1} as="h3" className="tw-title">Nobody. Untouchable.</In>
          )}
        </div>
        <div>
          <In d={3} as="p" className="tw-kicker">Your ATM</In>
          {w.atm ? (
            <>
              <In d={4} as="h3" className="tw-title">{w.atm.name}</In>
              <In d={5} as="p" className="tw-lede">You took about <b>{money(w.atm.amount)}</b> off them. {w.atm.shared >= 10 ? 'Every one of those nights, a donation.' : 'Thank you for your service.'}</In>
            </>
          ) : (
            <In d={4} as="h3" className="tw-title">Still looking.</In>
          )}
        </div>
      </div>
      <In d={6} as="p" className="tw-foot">Estimated: each night’s losses are split across that night’s winners.</In>
    </>
  );
}

function Tribe({ t }: { t: TribeStats }) {
  const awards = [
    t.mvp && { label: 'Group MVP', ...t.mvp },
    t.donor && { label: 'Most generous', ...t.donor },
    t.attendance && { label: 'Attendance king', ...t.attendance },
    t.improved && { label: 'Most improved', name: t.improved.name, value: t.improved.value },
    t.biggestPot && { label: 'Biggest night', name: t.biggestPot.value, value: t.biggestPot.name },
    t.chaos && { label: 'Most chaotic night', name: t.chaos.value, value: t.chaos.name },
    t.luckiest && { label: 'Luckiest all-ins', name: t.luckiest.name, value: t.luckiest.value },
    t.typicalFinish && { label: 'Games usually ended', name: t.typicalFinish, value: 'on live nights' },
  ].filter(Boolean) as { label: string; name: string; value: string }[];
  return (
    <>
      <In d={0} as="p" className="tw-kicker">The tribe’s year</In>
      <In d={1} as="h3" className="tw-huge is-md"><Count value={t.sessions} format={fmtInt} /> nights</In>
      <In d={2} as="p" className="tw-lede">
        {t.players} players, <Count value={t.moneyIn} format={fmtMoney} delay={1150} /> through the bank
        {t.liveHours >= 24 ? <>, and {(t.liveHours / 24).toFixed(1)} full days of live poker.</> : '.'}
      </In>
      <div className="tw-awards">
        {awards.map((a, i) => (
          <In d={3 + i} key={a.label} className="tw-award">
            <span>{a.label}</span>
            <b>{a.name}</b>
            <small>{a.value}</small>
          </In>
        ))}
      </div>
    </>
  );
}

function BottomLine({ w }: { w: PlayerWrap }) {
  const tone = w.totalPnl >= 0 ? 'tw-win' : 'tw-loss';
  const pool = w.regular ? 'regulars' : 'players';
  return (
    <>
      <In d={0} as="p" className="tw-kicker">Your bottom line</In>
      <In d={1} as="h3" className={`tw-huge is-md ${tone}`}>
        <Count value={w.totalPnl} format={fmtSigned} duration={1800} />
      </In>
      <In d={2} as="p" className="tw-lede">
        {w.rank != null ? <>You finished <b>{ordinal(w.rank)}</b> of {w.rankOf} {pool}.</> : <>No results on the books yet.</>}
        {' '}{w.rank === 1 ? 'Top of the tribe.' : w.rank != null && w.rank === w.rankOf ? 'Someone has to hold the table up.' : ''}
      </In>
      <Climb values={w.cumulative} win={w.totalPnl >= 0} />
      <div className="tw-rows">
        <Row d={3} label="Winning / losing nights" value={`${w.wins} / ${w.losses}`}
          note={w.nightsWithResult ? `Won ${Math.round((w.wins / w.nightsWithResult) * 100)}% of your nights` : undefined} />
        {w.roi != null && (
          <Row d={4} label="Return on buy-ins" tone={w.roi >= 0 ? 'win' : 'loss'}
            value={`${w.roi >= 0 ? '+' : '−'}${Math.abs(Math.round(w.roi * 100))}%`}
            note={`${w.roi >= 0 ? 'made' : 'lost'} ${Math.abs(Math.round(w.roi * 100))}¢ per dollar in`} />
        )}
        <Row d={5} label="Your hole cards" value={w.holeName} />
      </div>
    </>
  );
}

function ArchetypeFace({ w }: { w: PlayerWrap }) {
  const a = w.archetype;
  const [lead, ...rest] = a.title.split(' ');
  const name = rest.join(' ');
  const longest = Math.max(...name.split(/[\s-]/).map((p) => p.length));
  const size = Math.min(34, 190 / Math.max(longest, 4));
  return (
    <>
      <In d={0} as="p" className="tw-kicker">You are</In>
      <In d={1} as="h3" className="tw-archname" >
        <span>{lead}</span>
        <span style={{ fontSize: `${size}cqw` }}>{name}</span>
      </In>
      <In d={2} as="p" className="tw-lede">{a.blurb}</In>
      {w.styleTag && <In d={3}><span className="tw-pill">{w.styleTag}</span></In>}
      <div className="tw-traits">
        {w.traits.map((t, i) => (
          <In d={4 + i} key={t.label} className="tw-trait">
            <div><span>{t.low}</span><b>{t.label}</b><span>{t.high}</span></div>
            <div className="tw-bar"><i style={{ '--v': `${Math.max(6, Math.round(t.value * 100))}%`, '--d': 4 + i } as CSSProperties} /></div>
          </In>
        ))}
      </div>
      <In d={9} className="tw-pro">
        <span>Plays like</span>
        <div><b>{a.pro}</b><p>{a.proWhy}</p></div>
      </In>
    </>
  );
}

export function FaceContent({ id, w, tribe }: { id: CardId; w: PlayerWrap; tribe: TribeStats }) {
  switch (id) {
    case 'flop1': return <ShowingUp w={w} />;
    case 'flop2': return <HighsLows w={w} />;
    case 'flop3': return <Reloads w={w} tribe={tribe} />;
    case 'turn': return <Rivals w={w} />;
    case 'river': return <Tribe t={tribe} />;
    case 'hole1': return <BottomLine w={w} />;
    case 'hole2': return <ArchetypeFace w={w} />;
  }
}

/* ------------------------------------------------------------------ */

function nightNote(date: string, note: string) {
  const n = note && !/^online session/i.test(note) ? `, ${note}` : note ? ', online' : '';
  return `${shortDate(date)}${n}`.slice(0, 48);
}
