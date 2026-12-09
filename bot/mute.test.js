import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMute } from './mute.js';

// Luke is the biggest winner, so the bank player. George still owes.
function session(over = {}) {
  return {
    status: 'completed',
    bankPlayerId: null,
    players: [
      { id: 'luke', name: 'Luke', buyIns: [{ amount: 100, method: 'cash' }], cashOut: { amount: 300 } },
      { id: 'george', name: 'George', buyIns: [{ amount: 200, method: 'credit' }], cashOut: { amount: 0 } },
    ],
    ...over,
  };
}
const muted = { remindersMutedAt: '2026-12-09T00:00:00.000Z', remindersMutedBy: 'Luke' };

test('canMute: the bank player may mute', () => {
  assert.deepEqual(canMute({ session: session(), callerPlayerName: 'Luke' }), { ok: true, bank: 'Luke' });
});

test('canMute: a Manage Server admin may mute without being linked', () => {
  assert.equal(canMute({ session: session(), isAdmin: true }).ok, true);
});

test('canMute: the debtor cannot silence their own reminder', () => {
  const r = canMute({ session: session(), callerPlayerName: 'George' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Only the bank player \(\*\*Luke\*\*\)/);
});

test('canMute: an unlinked non-admin is told to /link first', () => {
  const r = canMute({ session: session() });
  assert.equal(r.ok, false);
  assert.match(r.reason, /\/link/);
});

test('canMute: muting twice is refused with a pointer to /unmute', () => {
  const r = canMute({ session: session(muted), callerPlayerName: 'Luke' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /already muted/);
});

test('canMute: unmute needs a muted session', () => {
  assert.equal(canMute({ session: session(muted), callerPlayerName: 'Luke', mute: false }).ok, true);
  const r = canMute({ session: session(), callerPlayerName: 'Luke', mute: false });
  assert.equal(r.ok, false);
  assert.match(r.reason, /aren't muted/);
});

test('canMute: unmute has the same permission rule as mute', () => {
  const r = canMute({ session: session(muted), callerPlayerName: 'George', mute: false });
  assert.equal(r.ok, false);
  assert.match(r.reason, /unmute this session's reminders/);
});
