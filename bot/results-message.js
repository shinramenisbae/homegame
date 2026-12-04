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

/**
 * How the banker pays a player, once someone has recorded the cash. The cash
 * was handed over at the table, so it is past tense; a transfer is still to come.
 */
function payoutNote(s) {
  const took = s.cashReceived > 0.005 ? `took ${formatCash(s.cashReceived)} cash` : '';
  const gets = s.bankReceived > 0.005 ? `gets ${formatCash(s.bankReceived)} by transfer` : '';
  const back = s.changeOwed > 0.005 ? `transfers ${formatCash(s.changeOwed)} back` : '';
  const note = [took, gets, back].filter(Boolean).join(', ');
  return note ? `  _(${note})_` : '';
}

/** Whole dollars when there are no cents: "$500", "$74.50". */
function dollars(n) {
  const v = Math.round(Math.abs(Number(n) || 0) * 100) / 100;
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Who pays whom, one line each, so the banker can see what to send and to whom
 * without working it out from the winners and losers.
 *
 * The collector's bank buy-ins, less whatever they sent straight back to
 * winners, are netted with anything the collector is owed or owes themself.
 */
function settleUpSection(session, settlements, bankName, cashSaved) {
  const collector = session.creditCollector || null;
  const collected = round2(settlements.reduce((sum, r) => sum + (r.bankBuyIn || 0), 0));
  const refunded = round2(settlements.reduce((sum, r) => sum + (r.collectorRefund || 0), 0));
  let collectorOwes = collected > 0.005 && collector !== bankName ? round2(collected - refunded) : 0;

  const pay = [];
  const paidOut = [];
  const done = [];
  for (const r of settlements) {
    if (r.playerName === bankName) continue;
    let owes = r.bankOwed + r.changeOwed;
    let why = '';
    if (r.changeOwed > 0.005) why = 'cash change';
    if (r.playerName === collector && collectorOwes > 0.005) {
      owes += collectorOwes;
      // The collector's amount mixes the buy-ins they hold with their own
      // result, so spell out the sum. A bare "(bank buy-ins)" next to $1300
      // read as "the buy-ins are $1300" when $500 of it was their own loss.
      why = `${dollars(collected)} bank buy-ins`;
      if (refunded > 0.005) why += ` − ${dollars(refunded)} sent back`;
      if (r.bankOwed > 0.005) why += ` + ${dollars(r.bankOwed)} own loss`;
      if (r.changeOwed > 0.005) why += ` + ${dollars(r.changeOwed)} cash change`;
      if (r.bankReceived > 0.005) why += ` − their ${dollars(r.bankReceived)} win`;
      collectorOwes = 0;
    }
    const net = round2(owes - r.bankReceived);
    if (net > 0.005) pay.push({ amount: net, line: `• ${r.playerName} ${dollars(net)}${why ? ` (${why})` : ''}` });
    else if (net < -0.005) paidOut.push({ amount: -net, line: `• ${r.playerName} ${dollars(-net)}` });
    else if (!(r.collectorRefund > 0.005)) done.push(r.playerName);
  }
  if (collectorOwes > 0.005) {
    pay.push({ amount: collectorOwes, line: `• ${collector || 'Whoever collected the bank buy-ins'} ${dollars(collectorOwes)} (bank buy-ins)` });
  }

  const rake = Number(session.rakeAmount) || 0;
  const holder = session.rakeHolder || bankName;
  if (rake > 0.005 && holder !== bankName) paidOut.push({ amount: rake, line: `• ${holder} ${dollars(rake)} (rake)` });

  const byAmount = (a, b) => b.amount - a.amount;
  let msg = '';
  if (!cashSaved) msg += '_Cash paid out not recorded yet, so this may change._\n';
  if (pay.length > 0) msg += `💸 **Pay ${bankName}**\n${pay.sort(byAmount).map((x) => x.line).join('\n')}\n\n`;
  if (paidOut.length > 0) msg += `🏦 **${bankName} pays**\n${paidOut.sort(byAmount).map((x) => x.line).join('\n')}\n\n`;
  for (const r of settlements) {
    if (r.collectorRefund > 0.005) {
      msg += `🔁 ${collector} → ${r.playerName} ${dollars(r.collectorRefund)} (their bank buy-in back)\n`;
    }
  }
  if (refunded > 0.005) msg += '\n';
  if (done.length > 0) msg += `✅ **Done**: ${done.join(', ')}\n\n`;
  return msg;
}

function formatResultsMessage(session, results, bankAccounts) {
  const winners = results.filter((r) => r.profit > 0.005);
  const losers = results.filter((r) => r.profit < -0.005);
  const evens = results.filter((r) => Math.abs(r.profit) <= 0.005);

  // The stored banker wins over the biggest winner. Sessions are re-pointed at
  // a regular when a newcomer wins big, and everything else — reminders,
  // /unpaid, /finish, the debt board — already reads bankPlayerId. Until this
  // did too, an override left the thread telling people to pay the wrong
  // person. An online session has no stored banker, so it still falls back.
  const stored = session.bankPlayerId
    ? results.find((r) => r.id === session.bankPlayerId)
    : null;
  const bankPlayer = stored || winners[0];
  const bankInfo = bankPlayer ? bankAccounts[bankPlayer.name] : null;

  // Settlement rows (cash vs bank split), keyed by player name for lookup. This
  // mirrors the Results page exactly, so e.g. a loser who paid partly in cash
  // shows what's already covered on the table vs still owed via bank transfer.
  const settlements = calculateSettlements(session);
  const settleByName = new Map(settlements.map((s) => [s.playerName, s]));
  const mode = bankPlayer ? cashMode(session, bankPlayer.id) : 'proportional';
  const cashRecorded = mode === 'saved';
  // Older sessions keep their proportional split, so they say what they said.
  const settleUp = bankPlayer && mode !== 'proportional';
  const noteFor = (name) => (cashRecorded && settleByName.has(name) ? payoutNote(settleByName.get(name)) : '');

  let msg = `🎲 **Session results — ${session.date}**\n`;
  msg += session.gameType === 'online' ? '🌐 _Online session_\n\n' : '🪑 _In-person session_\n\n';

  if (winners.length > 0) {
    msg += '🏆 **Winners**\n';
    for (const w of winners) {
      const isBank = bankPlayer && w.id === bankPlayer.id;
      msg += `• ${w.name}: **${formatMoney(w.profit)}**`;
      if (isBank) {
        msg += `  🏦 _(bank player — collects from losers)_\n`;
      } else {
        // Show bank info inline so the bank player can transfer winnings.
        const info = bankAccounts[w.name];
        if (info) {
          msg += ` → ${info.displayName} \`${info.account}\`${noteFor(w.name)}\n`;
        } else {
          msg += ` → _(no account on file)_${noteFor(w.name)}\n`;
        }
      }
    }
    msg += '\n';
  }

  if (losers.length > 0) {
    msg += `💸 **Losers** _(pay ${bankPlayer ? bankPlayer.name : 'the bank player'})_\n`;
    for (const l of losers) {
      msg += `• ${l.name}: ${formatMoney(l.profit)}`;
      // Annotate how the loss settles: cash already on the table vs bank transfer
      // still owed. Only show when there's a meaningful cash component, so the
      // common all-bank loser stays a clean one-liner.
      const s = settleByName.get(l.name);
      if (s && cashRecorded && s.netWithBank > 0.005) {
        // Lost on the night, but their own cash is coming back from the banker.
        msg += noteFor(l.name);
      } else if (s && s.cashBuyIn > 0.005) {
        const owed = s.bankOwed || 0;
        if (owed > 0.005) {
          msg += `  _(paid ${formatCash(s.cashBuyIn)} cash, owes ${formatCash(owed)} via bank)_`;
        } else {
          msg += `  _(paid in cash on the table)_`;
        }
      }
      msg += '\n';
    }
    msg += '\n';
  }

  if (evens.length > 0) {
    msg += `⚖️ **Even**: ${evens.map((e) => e.name).join(', ')}\n\n`;
  }

  // Rake left the table before anyone was paid. It is owed by the bank to
  // whoever is holding it, so the line says who that is — and says nothing at
  // all on a night when none was taken.
  const rakeAmount = Number(session.rakeAmount) || 0;
  if (rakeAmount > 0.005) {
    const holder = session.rakeHolder || (bankPlayer ? bankPlayer.name : null);
    const heldByBank = bankPlayer && holder === bankPlayer.name;
    msg += heldByBank
      ? `🧾 **Rake**: ${formatCash(rakeAmount)} — kept by ${holder}\n\n`
      : `🧾 **Rake**: ${formatCash(rakeAmount)} → ${holder || 'nobody named'}\n\n`;
  }

  if (settleUp) msg += settleUpSection(session, settlements, bankPlayer.name, cashRecorded);

  // Bank buy-ins were transferred on the night to the collector, who owes them
  // to the banker — the rake's mirror image. The settle-up list already says so.
  const collectedAmount = Math.round((session.players || []).reduce((sum, p) => sum + (p.buyIns || [])
    .filter((b) => b.method === 'bank')
    .reduce((s, b) => s + (Number(b.amount) || 0), 0), 0) * 100) / 100;
  if (collectedAmount > 0.005 && !settleUp) {
    const collector = session.creditCollector || null;
    msg += bankPlayer && collector === bankPlayer.name
      ? `💳 **Bank buy-ins**: ${formatCash(collectedAmount)} — kept by ${collector}\n\n`
      : `💳 **Bank buy-ins**: ${formatCash(collectedAmount)} — ${collector || 'whoever collected it'} → ${bankPlayer ? bankPlayer.name : 'the bank player'}\n\n`;
  }

  if (bankPlayer) {
    msg += `🏦 **Bank player: ${bankPlayer.name}**\n`;
    if (bankInfo) {
      msg += `   ${bankInfo.displayName}\n`;
      msg += `   \`${bankInfo.account}\`\n`;
    } else {
      msg += `   _(no bank account on file — losers, please ask ${bankPlayer.name} for their details)_\n`;
    }
  }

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
  if (streakAt !== -1) {
    tail = text.slice(streakAt);
  } else if (text.includes(HELP_HINT)) {
    tail = HELP_HINT;
  }

  // Discord refuses anything over 2000 characters. The hint gives way first,
  // the same as on the first post.
  const edited = `${above}${rebuilt}${tail}`;
  if (edited.length > DISCORD_LIMIT && tail.endsWith(HELP_HINT)) {
    return edited.slice(0, -HELP_HINT.length);
  }
  return edited;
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
