import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePerPlayerResults, formatResultsMessage, rebuildResultsMessage, isResultsPost, playerMentionIds } from './results-message.js';

// Two winners and a loser; Daniel H won the most, Stephen won less.
const session = (over = {}) => ({
  id: 's1',
  date: '2026-09-16',
  gameType: 'in-person',
  bankPlayerId: null,
  players: [
    { id: 'p-daniel', name: 'Daniel H', buyIns: [{ amount: 200 }], cashOut: { amount: 1415 } },
    { id: 'p-stephen', name: 'Stephen', buyIns: [{ amount: 100 }], cashOut: { amount: 300 } },
    { id: 'p-leo', name: 'Leo', buyIns: [{ amount: 600 }], cashOut: { amount: 583 } },
  ],
  ...over,
});

const accounts = {
  'Daniel H': { displayName: 'D Huang', account: '12-3456-7890123-00' },
  Stephen: { displayName: 'S Fang', account: '98-7654-3210987-00' },
  Leo: { displayName: 'L Chen', account: '11-2233-4455667-00' },
};

const messageFor = (s) => formatResultsMessage(s, computePerPlayerResults(s), accounts);

test('formatResultsMessage: with no stored banker the biggest winner banks', () => {
  const msg = messageFor(session());
  assert.match(msg, /🏦 Bank: \*\*Daniel H\*\* · D Huang `12-3456-7890123-00`/);
  assert.match(msg, /• Daniel H \*\*\+\$1215\*\* · 🏦 bank/);
});

test('formatResultsMessage: a stored banker overrides the biggest winner', () => {
  // The whole point of the override: Discord must name the person the tracker
  // says is holding the money, not whoever won the most.
  const msg = messageFor(session({ bankPlayerId: 'p-stephen' }));
  assert.match(msg, /🏦 Bank: \*\*Stephen\*\*/);
  assert.match(msg, /• Stephen \*\*\+\$200\*\* · 🏦 bank/);
  assert.doesNotMatch(msg, /Bank: \*\*Daniel H/);
});

test('formatResultsMessage: the banker is not also told to pay themselves', () => {
  const msg = messageFor(session({ bankPlayerId: 'p-stephen' }));
  // Stephen won, so he is in the winners list — as the bank, without an
  // account to transfer to.
  assert.match(msg, /• Stephen \*\*\+\$200\*\* · 🏦 bank\n/);
  // And Daniel H, no longer the bank, needs his account shown so he gets paid.
  assert.match(msg, /• Daniel H \*\*\+\$1215\*\* → `12-3456-7890123-00`/);
});

test('formatResultsMessage: a banker who lost is still named as the bank', () => {
  const msg = messageFor(session({ bankPlayerId: 'p-leo' }));
  assert.match(msg, /🏦 Bank: \*\*Leo\*\* · L Chen/);
  assert.match(msg, /• Leo \*\*−\$17\*\* · 🏦 bank/);
});

test('formatResultsMessage: a stored banker who has left the session falls back', () => {
  const msg = messageFor(session({ bankPlayerId: 'gone' }));
  assert.match(msg, /🏦 Bank: \*\*Daniel H\*\*/);
});

test('formatResultsMessage: rake is shown as owed to whoever holds it', () => {
  const msg = messageFor(session({ rakeAmount: 133, rakeHolder: 'Stephen' }));
  assert.match(msg, /🧾 Donations \$133: Daniel H pays Stephen/);
});

test('formatResultsMessage: rake held by the banker moves no money', () => {
  const msg = messageFor(session({ rakeAmount: 133, rakeHolder: null }));
  assert.match(msg, /🧾 Donations \$133, kept by Daniel H/);
});

test('formatResultsMessage: a night with no rake says nothing about it', () => {
  assert.doesNotMatch(messageFor(session({ rakeAmount: 0 })), /Donations/);
});

const STREAK_TAIL = '\n📈 **Streak watch**\n🔥 Jordan has won 3 in a row\n\n\n_New here? Run `/help`._';

test('rebuildResultsMessage: the streak lines posted at the time are kept, the old /help hint is not', () => {
  // Streaks were true when the session was posted. Recomputing them weeks later
  // would rewrite history, so they are carried over untouched. The hint is gone
  // from the short format, so an edit drops it too.
  const original = `🎲 **Session results — 2026-09-16**\nold body${STREAK_TAIL}`;
  const rebuilt = rebuildResultsMessage(original, '🎲 **Session results — 2026-09-16**\nnew body');
  assert.equal(rebuilt, '🎲 **Session results — 2026-09-16**\nnew body\n📈 **Streak watch**\n🔥 Jordan has won 3 in a row');
});

test('rebuildResultsMessage: the role mention stays at the top', () => {
  const original = `<@&12345>\n🎲 **Session results — 2026-09-16**\nold body${STREAK_TAIL}`;
  const rebuilt = rebuildResultsMessage(original, '🎲 **Session results — 2026-09-16**\nnew body');
  assert.ok(rebuilt.startsWith('<@&12345>\n'));
  assert.match(rebuilt, /new body/);
  assert.match(rebuilt, /Streak watch/);
});

test('rebuildResultsMessage: a message with no streaks loses its old help hint', () => {
  const original = '🎲 **Session results — 2026-09-16**\nold body\n\n\n_New here? Run `/help`._';
  const rebuilt = rebuildResultsMessage(original, '🎲 **Session results — 2026-09-16**\nnew body');
  assert.equal(rebuilt, '🎲 **Session results — 2026-09-16**\nnew body');
});

test('rebuildResultsMessage: a bare message is simply replaced', () => {
  const rebuilt = rebuildResultsMessage('🎲 **Session results — 2026-09-16**\nold body', 'new body only');
  assert.equal(rebuilt, 'new body only');
});

// Leo owed his $500 limit and transferred Stephen $300 more on the night.
const withBankBuyIns = (over = {}) => session({
  creditCollector: 'Stephen',
  players: [
    { id: 'p-daniel', name: 'Daniel H', buyIns: [{ amount: 200, method: 'cash' }], cashOut: { amount: 1000 } },
    { id: 'p-leo', name: 'Leo', buyIns: [{ amount: 500, method: 'credit' }, { amount: 300, method: 'bank' }], cashOut: { amount: 0 } },
  ],
  ...over,
});

test('formatResultsMessage: bank buy-ins go from the collector to the banker', () => {
  const msg = messageFor(withBankBuyIns());
  assert.match(msg, /💳 Bank buy-ins \$300: Stephen pays Daniel H/);
  // Leo lost all $800 he bought in for.
  assert.match(msg, /• Leo \*\*−\$800\*\* · pays Daniel H/);
});

test('formatResultsMessage: a collector who banks keeps the bank buy-ins', () => {
  const msg = messageFor(withBankBuyIns({ bankPlayerId: 'p-daniel', creditCollector: 'Daniel H' }));
  assert.match(msg, /💳 Bank buy-ins \$300, kept by Daniel H/);
});

test('formatResultsMessage: no bank buy-ins, no line', () => {
  assert.doesNotMatch(messageFor(session()), /Bank buy-ins/);
});

test('isResultsPost: found whether or not it opens with the poker role mention', () => {
  const body = messageFor(session());
  assert.equal(isResultsPost(body), true);
  assert.equal(isResultsPost(`<@&1511234576104820746>\n${body}`), true);
});

test('isResultsPost: other bot posts are not results', () => {
  assert.equal(isResultsPost('✅ **Nick** marked as paid. 🎉 Everyone has paid!'), false);
  assert.equal(isResultsPost('💸 **Still unpaid — 2026-11-05**'), false);
  assert.equal(isResultsPost(''), false);
  assert.equal(isResultsPost(undefined), false);
});

// Simon is owed $495 and Min, who lost, is owed $450 of her own cash back.
const withCash = (cash = {}) => session({
  bankPlayerId: 'p-leo',
  cashInFifties: 1,
  players: [
    { id: 'p-leo', name: 'Leo', buyIns: [{ amount: 250, method: 'credit' }], cashOut: { amount: 800 } },
    { id: 'p-simon', name: 'Simon', cashPaid: cash.simon, buyIns: [{ amount: 400, method: 'credit' }], cashOut: { amount: 895 } },
    { id: 'p-min', name: 'Min', cashPaid: cash.min, buyIns: [{ amount: 1000, method: 'cash' }, { amount: 500, method: 'credit' }], cashOut: { amount: 950 } },
  ],
});

test('formatResultsMessage: says nothing about cash until someone records it', () => {
  const msg = messageFor(withCash());
  // Until then the cash is only suggested, so it reads as still to happen.
  assert.doesNotMatch(msg, /took \$/);
  assert.match(msg, /Cash paid out not recorded yet/);
  assert.match(msg, /• Min \*\*−\$550\*\* · takes \$450 cash\n/);
});

test('formatResultsMessage: recorded cash shows how each player is paid', () => {
  const msg = messageFor(withCash({ simon: 500, min: 450 }));
  assert.match(msg, /• Simon \*\*\+\$495\*\* · took \$500 cash, pays Leo \$5 \(cash change\)/);
  assert.match(msg, /• Min \*\*−\$550\*\* · took \$450 cash\n/);
});

test('formatResultsMessage: cash already taken and a transfer still to come read differently', () => {
  const msg = messageFor(withCash({ simon: 300, min: 450 }));
  assert.match(msg, /• Simon \*\*\+\$495\*\* · took \$300 cash, gets \$195 _\(no account on file\)_/);
});

test('formatResultsMessage: a player recorded with no cash is paid by transfer', () => {
  const msg = messageFor(withCash({ simon: 0, min: 450 }));
  assert.match(msg, /• Simon \*\*\+\$495\*\* · gets \$495 _\(no account on file\)_/);
});

test('rebuildResultsMessage: keeps the role mention and heater banner above the heading', () => {
  const above = '<@&123>\n# 🚨🔥 6 IN A ROW 🔥🚨\n\n';
  const rebuilt = rebuildResultsMessage(`${above}🎲 **Session results — 2026-11-05**\nold`, '🎲 **Session results — 2026-11-05**\nnew');
  assert.equal(rebuilt, `${above}🎲 **Session results — 2026-11-05**\nnew`);
});

test('rebuildResultsMessage: never exceeds the Discord limit', () => {
  const rebuilt = rebuildResultsMessage('🎲 **Session results — d**\n📈 **Streak watch**\nx', 'y'.repeat(2100));
  assert.equal(rebuilt.length, 2000);
});

// 13/11: Daniel H banks and Nick collects the bank buy-ins.
const friday = () => session({
  bankPlayerId: 'p-dan',
  cashInFifties: 1,
  collectorRefunds: 1,
  creditCollector: 'Nick',
  players: [
    { id: 'p-dan', name: 'Daniel H', buyIns: [{ amount: 300, method: 'credit' }], cashOut: { amount: 1226 } },
    { id: 'p-alvin', name: 'Alvin', cashPaid: 700, buyIns: [{ amount: 500, method: 'credit' }, { amount: 400, method: 'bank' }], cashOut: { amount: 1595 } },
    { id: 'p-simon', name: 'Simon', cashPaid: 170, buyIns: [{ amount: 500, method: 'credit' }, { amount: 100, method: 'bank' }], cashOut: { amount: 915 } },
    { id: 'p-stephen', name: 'Stephen', cashPaid: 0, buyIns: [{ amount: 100, method: 'credit' }], cashOut: { amount: 308 } },
    { id: 'p-nick', name: 'Nick', cashPaid: 0, buyIns: [{ amount: 500, method: 'credit' }], cashOut: { amount: 516 } },
    { id: 'p-jordan', name: 'Jordan', cashPaid: 450, buyIns: [{ amount: 1000, method: 'cash' }, { amount: 300, method: 'credit' }], cashOut: { amount: 734 } },
    { id: 'p-adam', name: 'Adam', cashPaid: 500, buyIns: [{ amount: 200, method: 'credit' }], cashOut: { amount: 626 } },
    { id: 'p-leo', name: 'Leo', buyIns: [{ amount: 500, method: 'credit' }, { amount: 400, method: 'bank' }], cashOut: { amount: 0 } },
    { id: 'p-dy', name: 'Daniel Y', buyIns: [{ amount: 500, method: 'cash' }, { amount: 300, method: 'bank' }], cashOut: { amount: 0 } },
    { id: 'p-min', name: 'Min', cashPaid: 780, buyIns: [{ amount: 1100, method: 'cash' }], cashOut: { amount: 780 } },
  ],
});

// What each line says moves between the banker and everyone else. Cash is
// the banker's own table money going out; "pays" comes in; "gets" goes out.
function bankerBalance(msg, bankName) {
  let net = 0;
  for (const line of msg.split('\n').filter((l) => l.startsWith('• '))) {
    const pays = line.match(new RegExp(`pays ${bankName} \\$(\\d+(?:\\.\\d+)?)`));
    const gets = line.match(/gets \$(\d+(?:\.\d+)?)/);
    if (pays) net += Number(pays[1]);
    if (gets) net -= Number(gets[1]);
  }
  return net;
}

test('settle-up: one line per player says what they do, winners and losers apart', () => {
  const msg = messageFor(friday());
  const winners = msg.slice(msg.indexOf('🏆 **Winners**'), msg.indexOf('💸 **Losers**')).trim();
  assert.equal(winners, [
    '🏆 **Winners**',
    '• Daniel H **+$926** · 🏦 bank',
    '• Alvin **+$695** · took $700 cash, $400 back from Nick, pays Daniel H $5 (cash change)',
    '• Adam **+$426** · took $500 cash, pays Daniel H $74 (cash change)',
    '• Simon **+$315** · took $170 cash, gets $145 _(no account on file)_, $100 back from Nick',
    '• Stephen **+$208** · gets $208 → `98-7654-3210987-00`',
    '• Nick **+$16** · pays Daniel H $684 ($1200 bank buy-ins − $500 sent back − their $16 win), sends Alvin $400 back, sends Simon $100 back',
  ].join('\n'));
  const losers = msg.slice(msg.indexOf('💸 **Losers**'), msg.indexOf('_New here')).trim();
  assert.equal(losers, [
    '💸 **Losers**',
    '• Min **−$320** · took $780 cash',
    '• Jordan **−$566** · took $450 cash, pays Daniel H $16 (cash change)',
    '• Daniel Y **−$800** · ✅ settled',
    '• Leo **−$900** · pays Daniel H $500',
  ].join('\n'));
});

test('settle-up: the money adds up for the banker', () => {
  // In: 684 + 500 + 74 + 16 + 5. Out: 208 + 145. What is left is Daniel H's
  // $926 win, since every dollar of the $2,600 cash on the table went out.
  assert.equal(bankerBalance(messageFor(friday()), 'Daniel H'), 926);
});

test('settle-up: the bank buy-ins line gives way to it', () => {
  assert.doesNotMatch(messageFor(friday()), /💳/);
});

test('settle-up: warns while the cash is only a suggestion', () => {
  const s = friday();
  for (const p of s.players) delete p.cashPaid;
  assert.match(messageFor(s), /Cash paid out not recorded yet/);
});

test('settle-up: older sessions keep their proportional wording', () => {
  const msg = messageFor(session());
  assert.doesNotMatch(msg, /✅|gets \$/);
  assert.match(msg, /• Stephen \*\*\+\$200\*\* → `98-7654-3210987-00`/);
});

test('settle-up: a session settled the old way routes everything via the banker', () => {
  const msg = messageFor({ ...friday(), collectorRefunds: 0 });
  assert.match(msg, /• Nick \*\*\+\$16\*\* · pays Daniel H \$1184 \(\$1200 bank buy-ins − their \$16 win\)\n/);
  assert.match(msg, /• Alvin \*\*\+\$695\*\* · took \$700 cash, gets \$395/);
  assert.doesNotMatch(msg, /back from|sends/);
});

// 4/12: Stephen collects the bank buy-ins and lost $500 on credit himself.
// "$1300 (bank buy-ins)" read as if the buy-ins alone were $1300.
const dec4 = () => session({
  date: '2026-12-04',
  bankPlayerId: 'p-min',
  cashInFifties: 1,
  collectorRefunds: 1,
  creditCollector: 'Stephen',
  players: [
    { id: 'p-alvin', name: 'Alvin', buyIns: [{ amount: 500, method: 'credit' }], cashOut: { amount: 0 } },
    { id: 'p-dh', name: 'Daniel H', cashPaid: 0, buyIns: [{ amount: 500, method: 'credit' }, { amount: 500, method: 'bank' }], cashOut: { amount: 1162 } },
    { id: 'p-dy', name: 'Daniel Y', cashPaid: 0, buyIns: [{ amount: 500, method: 'credit' }], cashOut: { amount: 698 } },
    { id: 'p-george', name: 'George', buyIns: [{ amount: 500, method: 'credit' }, { amount: 800, method: 'bank' }], cashOut: { amount: 500 } },
    { id: 'p-jordan', name: 'Jordan', cashPaid: 650, buyIns: [{ amount: 1000, method: 'cash' }], cashOut: { amount: 576 } },
    { id: 'p-leo', name: 'Leo', cashPaid: 0, buyIns: [{ amount: 500, method: 'credit' }], cashOut: { amount: 595 } },
    { id: 'p-min', name: 'Min', buyIns: [{ amount: 500, method: 'credit' }], cashOut: { amount: 1435 } },
    { id: 'p-nick', name: 'Nick', cashPaid: 0, buyIns: [{ amount: 100, method: 'credit' }], cashOut: { amount: 934 } },
    { id: 'p-stephen', name: 'Stephen', buyIns: [{ amount: 500, method: 'credit' }], cashOut: { amount: 0 } },
  ],
});

test('4/12: the whole post, short, with winners and losers apart', () => {
  const accts = {
    Min: { displayName: 'Min RYOU', account: '12-3233-0581196-50' },
    Nick: { displayName: 'Nicholas SUR', account: '12-3638-0108188-00' },
    'Daniel Y': { displayName: 'Daniel YANG', account: '12-3089-0003825-50' },
    Leo: { displayName: 'LEO GAO', account: '12-3233-0452247-50' },
  };
  const msg = formatResultsMessage(dec4(), computePerPlayerResults(dec4()), accts);
  assert.equal(msg, [
    '🎲 **Session results — Fri 4 Dec 2026** · in person',
    '🏦 Bank: **Min** · Min RYOU `12-3233-0581196-50`',
    '',
    '🏆 **Winners**',
    '• Min **+$935** · 🏦 bank',
    '• Nick **+$834** · gets $834 → `12-3638-0108188-00`',
    '• Daniel Y **+$198** · gets $198 → `12-3089-0003825-50`',
    '• Daniel H **+$162** · gets $162 _(no account on file)_, $500 back from Stephen',
    '• Leo **+$95** · gets $95 → `12-3233-0452247-50`',
    '',
    '💸 **Losers**',
    '• Jordan **−$424** · took $650 cash, pays Min $74 (cash change)',
    '• Alvin **−$500** · pays Min $500',
    '• Stephen **−$500** · pays Min $1300 ($1300 bank buy-ins − $500 sent back + $500 own loss), sends Daniel H $500 back',
    '• George **−$800** · ✅ settled',
    '',
    '_New here? Run `/help`._',
    '',
  ].join('\n'));
  assert.ok(msg.length < 700);
});

test('the /help hint sits under the results, above the streaks, and can be left off', () => {
  const accts = {};
  const msg = formatResultsMessage(dec4(), computePerPlayerResults(dec4()), accts);
  assert.ok(msg.endsWith('✅ settled\n\n_New here? Run `/help`._\n'));
  const bare = formatResultsMessage(dec4(), computePerPlayerResults(dec4()), accts, { help: false });
  assert.doesNotMatch(bare, /New here/);
  assert.ok(bare.endsWith('✅ settled\n'));
  // Edited into an old post, the hint appears once, above the streaks.
  const old = `🎲 **Session results — 2026-12-04**\nold${STREAK_TAIL}`;
  const edited = rebuildResultsMessage(old, msg);
  assert.equal(edited.match(/New here/g).length, 1);
  assert.ok(edited.indexOf('New here') < edited.indexOf('Streak watch'));
});

test('4/12: the money adds up for Min', () => {
  // In: 1300 + 500 + 74, plus $350 cash left on the table. Out: 834 + 198 + 162 + 95.
  assert.equal(bankerBalance(messageFor(dec4()), 'Min') + 350, 935);
});

test('a player who broke even with nothing to do is listed by name only', () => {
  const s = dec4();
  s.players.push({ id: 'p-even', name: 'Evan', cashPaid: 0, buyIns: [{ amount: 200, method: 'credit' }], cashOut: { amount: 200 } });
  assert.match(messageFor(s), /⚖️ \*\*Even\*\*: Evan\n/);
});

test('a player who broke even but is owed a bank buy-in back gets a line', () => {
  const s = dec4();
  s.players.push({ id: 'p-even', name: 'Evan', cashPaid: 0, buyIns: [{ amount: 200, method: 'credit' }, { amount: 300, method: 'bank' }], cashOut: { amount: 500 } });
  assert.match(messageFor(s), /⚖️ \*\*Even\*\*\n• Evan \*\*\+\$0\*\* · \$300 back from Stephen\n/);
});

test('playerMentionIds: linked players in seat order, once each, unlinked skipped', () => {
  const links = { u1: 'Leo', u2: 'Daniel H', u3: 'Leo', u4: 'Ghost' };
  assert.deepEqual(playerMentionIds(session(), links), ['u2', 'u1']);
  assert.deepEqual(playerMentionIds(session(), {}), []);
  assert.deepEqual(playerMentionIds({}, links), []);
});
