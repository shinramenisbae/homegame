// The results message: what gets posted in a session's thread.
//
// Lifted out of index.js so the first post and any later edit build the text
// the same way — the banker can be changed by hand after a session, and the
// posted message has to be corrected rather than left naming the wrong person.
//
// Pure: no Discord, no network, so every line of the message is testable.

import { calculateSettlements, cashMode } from './settlement.js';

function computePerPlayerResults(session) {
  // Returns [{id, name, profit}] sorted by profit desc
  return (session.players || [])
    .map((p) => {
      const buyIn = (p.buyIns || []).reduce((s, b) => s + (Number(b.amount) || 0), 0);
      const cashOut = p.cashOut ? Number(p.cashOut.amount) || 0 : Number(p.cashOutAmount) || 0;
      return { id: p.id, name: p.name, profit: cashOut - buyIn };
    })
    .sort((a, b) => b.profit - a.profit);
}

function formatMoney(n) {
  const sign = n >= 0 ? '+' : '−';
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

/** Plain dollar amount (no +/- sign), for cash/bank annotations. */
function formatCash(n) {
  return `$${Math.abs(Number(n) || 0).toFixed(2)}`;
}

/** Whole dollars when there are no cents: "$500", "$74.50". */
function dollars(n) {
  const v = Math.round(Math.abs(Number(n) || 0) * 100) / 100;
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}

/** Signed result, no cents unless there are some: "+$935", "−$500". */
function signed(n) {
  return `${n >= 0 ? '+' : '−'}${dollars(n)}`;
}

const HELP_LINE = '_New here? Run `/help`._';

const round2 = (n) => Math.round(n * 100) / 100;
const some = (n) => (Number(n) || 0) > 0.005;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12-04" → "Fri 4 Dec 2026"; anything else is shown as given. */
function prettyDate(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return String(date || '');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${m[1]}`;
}

/**
 * What each player has to do to settle, by name, for sessions that settle up
 * (cash recorded or suggested). One entry per player other than the banker:
 *   { pays, why, gets, cash, refundFrom, refunds: [{to, amount}] }
 *
 * The collector's bank buy-ins, less whatever they sent straight back to
 * winners, are netted with anything the collector is owed or owes themself,
 * and the sum is spelled out: a bare "$1300" next to "bank buy-ins" read as
 * "the buy-ins are $1300" when $500 of it was their own loss.
 */
function settleActions(session, settlements, bankName) {
  const collector = session.creditCollector || null;
  const collected = round2(settlements.reduce((sum, r) => sum + (r.bankBuyIn || 0), 0));
  const refunded = round2(settlements.reduce((sum, r) => sum + (r.collectorRefund || 0), 0));
  let collectorOwes = some(collected) && collector !== bankName ? round2(collected - refunded) : 0;

  const actions = new Map();
  for (const r of settlements) {
    if (r.playerName === bankName) continue;
    let owes = r.bankOwed + r.changeOwed;
    let why = '';
    if (some(r.changeOwed)) why = 'cash change';
    if (r.playerName === collector && some(collectorOwes)) {
      owes += collectorOwes;
      why = `${dollars(collected)} bank buy-ins`;
      if (some(refunded)) why += ` − ${dollars(refunded)} sent back`;
      if (some(r.bankOwed)) why += ` + ${dollars(r.bankOwed)} own loss`;
      if (some(r.changeOwed)) why += ` + ${dollars(r.changeOwed)} cash change`;
      if (some(r.bankReceived)) why += ` − their ${dollars(r.bankReceived)} win`;
      collectorOwes = 0;
    }
    const net = round2(owes - r.bankReceived);
    actions.set(r.playerName, {
      pays: net > 0.005 ? net : 0,
      why,
      gets: net < -0.005 ? -net : 0,
      cash: r.cashReceived || 0,
      refundFrom: some(r.collectorRefund) ? collector : null,
      refund: r.collectorRefund || 0,
      refunds: [],
    });
  }
  // The collector sends winners their bank buy-ins straight back.
  if (collector && actions.has(collector)) {
    for (const r of settlements) {
      if (some(r.collectorRefund)) actions.get(collector).refunds.push({ to: r.playerName, amount: r.collectorRefund });
    }
  }
  // A collector who didn't play still owes the banker what they hold.
  const orphan = some(collectorOwes)
    ? { who: collector || 'Whoever collected the bank buy-ins', amount: collectorOwes }
    : null;
  return { actions, orphan };
}

/** Where to send a winner's money: their account, or a flag that there isn't one. */
function accountFor(name, bankAccounts) {
  const info = bankAccounts[name];
  return info ? ` → \`${info.account}\`` : ' _(no account on file)_';
}

/** One player's line in a settle-up session. */
function settleLine(player, a, bankName, bankAccounts, cashRecorded) {
  const parts = [];
  if (some(a.cash)) parts.push(`${cashRecorded ? 'took' : 'takes'} ${dollars(a.cash)} cash`);
  if (a.gets) parts.push(`gets ${dollars(a.gets)}${accountFor(player.name, bankAccounts)}`);
  if (a.refundFrom) parts.push(`${dollars(a.refund)} back from ${a.refundFrom}`);
  if (a.pays) parts.push(`pays ${bankName} ${dollars(a.pays)}${a.why ? ` (${a.why})` : ''}`);
  for (const r of a.refunds) parts.push(`sends ${r.to} ${dollars(r.amount)} back`);
  const action = parts.length ? parts.join(', ') : '✅ settled';
  return `• ${player.name} **${signed(player.profit)}** · ${action}`;
}

/** One player's line in an older session, settled with a proportional cash split. */
function legacyLine(player, s, bankName, bankAccounts) {
  let line = `• ${player.name} **${signed(player.profit)}**`;
  if (player.profit > 0.005) return line + accountFor(player.name, bankAccounts);
  if (player.profit < -0.005 && s && some(s.cashBuyIn)) {
    return line + (some(s.bankOwed)
      ? ` · paid ${dollars(s.cashBuyIn)} cash, owes ${bankName} ${dollars(s.bankOwed)}`
      : ' · paid in cash on the table');
  }
  if (player.profit < -0.005) return line + ` · pays ${bankName}`;
  return line;
}

/**
 * The results post: one line per player saying what they won or lost and what
 * they have to do about it, winners and losers kept apart. Everything someone
 * needs is on their own line, so nobody cross-checks a second list.
 */
function formatResultsMessage(session, results, bankAccounts, { help = true } = {}) {
  const winners = results.filter((r) => r.profit > 0.005);
  const losers = results.filter((r) => r.profit < -0.005);
  const evens = results.filter((r) => Math.abs(r.profit) <= 0.005);

  // The stored banker wins over the biggest winner. Sessions are re-pointed at
  // a regular when a newcomer wins big, and everything else — reminders,
  // /unpaid, /finish, the debt board — already reads bankPlayerId. An online
  // session has no stored banker, so it still falls back.
  const stored = session.bankPlayerId
    ? results.find((r) => r.id === session.bankPlayerId)
    : null;
  const bankPlayer = stored || winners[0];
  const bankName = bankPlayer ? bankPlayer.name : 'the bank player';
  const bankInfo = bankPlayer ? bankAccounts[bankPlayer.name] : null;

  // Settlement rows mirror the Results page exactly.
  const settlements = calculateSettlements(session);
  const settleByName = new Map(settlements.map((s) => [s.playerName, s]));
  const mode = bankPlayer ? cashMode(session, bankPlayer.id) : 'proportional';
  const cashRecorded = mode === 'saved';
  // Older sessions keep their proportional split, so they say what they said.
  const settleUp = bankPlayer && mode !== 'proportional';
  const { actions, orphan } = settleUp
    ? settleActions(session, settlements, bankPlayer.name)
    : { actions: new Map(), orphan: null };

  const lineFor = (p) => {
    if (bankPlayer && p.id === bankPlayer.id) return `• ${p.name} **${signed(p.profit)}** · 🏦 bank`;
    if (settleUp && actions.has(p.name)) return settleLine(p, actions.get(p.name), bankName, bankAccounts, cashRecorded);
    return legacyLine(p, settleByName.get(p.name), bankName, bankAccounts);
  };

  let msg = `🎲 **Session results — ${prettyDate(session.date)}** · ${session.gameType === 'online' ? 'online' : 'in person'}\n`;
  if (bankPlayer) {
    msg += bankInfo
      ? `🏦 Bank: **${bankName}** · ${bankInfo.displayName} \`${bankInfo.account}\`\n`
      : `🏦 Bank: **${bankName}** _(no account on file — ask ${bankName} for details)_\n`;
  }
  if (settleUp && !cashRecorded) msg += '_Cash paid out not recorded yet, so this may change._\n';
  msg += '\n';

  if (winners.length > 0) msg += `🏆 **Winners**\n${winners.map(lineFor).join('\n')}\n\n`;
  if (losers.length > 0) msg += `💸 **Losers**\n${losers.map(lineFor).join('\n')}\n\n`;
  if (evens.length > 0) {
    // Someone who broke even usually has nothing to do; list them on one line
    // unless they do (a bank buy-in coming back, say).
    const busy = evens.filter((e) => settleUp && actions.has(e.name) && !lineFor(e).endsWith('✅ settled'));
    const idle = evens.filter((e) => !busy.includes(e));
    msg += '⚖️ **Even**';
    msg += busy.length ? `\n${busy.map(lineFor).join('\n')}` : '';
    msg += idle.length ? `${busy.length ? '\n• ' : ': '}${idle.map((e) => e.name).join(', ')}` : '';
    msg += '\n\n';
  }

  if (orphan) msg += `💳 ${orphan.who} pays ${bankName} ${dollars(orphan.amount)} (bank buy-ins)\n`;

  // Rake left the table before anyone was paid; it is owed by the bank to
  // whoever is holding it. Nothing at all on a night when none was taken.
  const rakeAmount = Number(session.rakeAmount) || 0;
  if (some(rakeAmount)) {
    const holder = session.rakeHolder || (bankPlayer ? bankPlayer.name : null);
    msg += bankPlayer && holder === bankPlayer.name
      ? `🧾 Donations ${dollars(rakeAmount)}, kept by ${holder}\n`
      : `🧾 Donations ${dollars(rakeAmount)}: ${bankName} pays ${holder || 'nobody named'}\n`;
  }

  // Without a settle-up the bank buy-ins get their own line: the collector
  // owes them to the banker. With one, the collector's line already says so.
  const collectedAmount = round2((session.players || []).reduce((sum, p) => sum + (p.buyIns || [])
    .filter((b) => b.method === 'bank')
    .reduce((s, b) => s + (Number(b.amount) || 0), 0), 0));
  if (some(collectedAmount) && !settleUp) {
    const collector = session.creditCollector || null;
    msg += bankPlayer && collector === bankPlayer.name
      ? `💳 Bank buy-ins ${dollars(collectedAmount)}, kept by ${collector}\n`
      : `💳 Bank buy-ins ${dollars(collectedAmount)}: ${collector || 'whoever collected them'} pays ${bankName}\n`;
  }

  msg = msg.replace(/\n+$/, '\n');
  // A help command nobody thinks to run is worth nothing, so point at it from
  // the one message everyone reads. It sits under the results, above the
  // streaks, and is the first thing dropped if the post runs long.
  if (help) msg += `\n${HELP_LINE}\n`;
  return msg;
}

/**
 * Discord user ids of everyone who played the session and is linked, in seat
 * order, each once. Mentioning them by name is what pulls every player into
 * the session thread — a role mention doesn't reliably add role members to a
 * thread, and someone without the role was never pinged at all.
 *
 * @param {object} session
 * @param {Record<string, string>} links discordUserId → playerName
 * @returns {string[]}
 */
function playerMentionIds(session, links) {
  const userFor = {};
  for (const [uid, name] of Object.entries(links || {})) {
    if (!(name in userFor)) userFor[name] = uid;
  }
  const ids = [];
  for (const p of session.players || []) {
    const uid = userFor[p.name];
    if (uid && !ids.includes(uid)) ids.push(uid);
  }
  return ids;
}

const RESULTS_HEADING = '🎲 **Session results —';
const DISCORD_LIMIT = 2000;

// Everything the original message carried after the results themselves.
const STREAK_HEADING = '\n📈 **Streak watch**';
const HELP_HINT = '\n\n\n_New here? Run `/help`._';

/**
 * Puts a corrected results body back into a message that is already posted.
 *
 * Two things are carried over rather than recomputed. Whatever sits above the
 * heading — the role mention, so the edit doesn't re-ping a thread, and any
 * heater banner. And the streak lines. Both were true the night they were
 * posted — recalculating them weeks later would rewrite history, and might say
 * nothing at all now that later sessions exist.
 *
 * @param {string} original the message as posted
 * @param {string} rebuilt the new results body
 * @returns {string}
 */
function rebuildResultsMessage(original, rebuilt) {
  const text = String(original || '');

  const headingAt = text.indexOf(RESULTS_HEADING);
  const above = headingAt > 0 ? text.slice(0, headingAt) : '';

  let tail = '';
  const streakAt = text.indexOf(STREAK_HEADING);
  if (streakAt !== -1) tail = text.slice(streakAt);
  // Older posts put the /help hint after the streaks. The new body carries it
  // above them, so drop the old copy rather than show it twice.
  if (tail.endsWith(HELP_HINT)) tail = tail.slice(0, -HELP_HINT.length);

  return `${above}${rebuilt}${tail}`.slice(0, DISCORD_LIMIT);
}

/**
 * Is this message a results post? Recognised by its heading, not its first
 * character: with a poker role set the post opens with the role mention.
 * @param {string} content
 */
function isResultsPost(content) {
  return (content || '').includes(RESULTS_HEADING);
}

export { computePerPlayerResults, formatMoney, formatCash, formatResultsMessage, rebuildResultsMessage, isResultsPost, playerMentionIds };
