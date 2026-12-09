// Deciding whether a session's daily payment reminders can be muted.
//
// Sometimes a debt is on hold for reasons the group has agreed to (someone's
// going through something), and a daily ping about it does more harm than
// good. /mute in that session's thread stops its reminders until /unmute.
//
// Only the bank player for that night, or someone with Manage Server, may do
// it: otherwise the person who owes could simply silence their own reminder.
//
// Pure and separate from index.js so every refusal path is testable without
// Discord or a database.

import { bankPlayerName } from './settle.js';

/**
 * @param {object} args
 * @param {object} args.session full session row
 * @param {string|null} args.callerPlayerName the caller's linked player, if any
 * @param {boolean} args.isAdmin caller holds Manage Server
 * @param {boolean} args.mute true for /mute, false for /unmute
 * @returns {{ok: true, bank: string|null} | {ok: false, reason: string}}
 */
function canMute({ session, callerPlayerName = null, isAdmin = false, mute = true } = {}) {
  const bank = bankPlayerName(session);
  const verb = mute ? 'mute' : 'unmute';

  if (!isAdmin) {
    if (!callerPlayerName) {
      return {
        ok: false,
        reason: 'I don\'t know who you are yet. Run `/link player:<your name>` first, '
          + 'or ask someone with **Manage Server** to run this.',
      };
    }
    if (!bank || callerPlayerName !== bank) {
      return {
        ok: false,
        reason: `Only the bank player${bank ? ` (**${bank}**)` : ''} or someone with `
          + `**Manage Server** can ${verb} this session's reminders.`,
      };
    }
  }

  const muted = Boolean(session?.remindersMutedAt);
  if (mute && muted) {
    return { ok: false, reason: 'This session\'s reminders are already muted. Use `/unmute` to turn them back on.' };
  }
  if (!mute && !muted) {
    return { ok: false, reason: 'This session\'s reminders aren\'t muted, so there is nothing to unmute.' };
  }
  return { ok: true, bank };
}

export { canMute };
