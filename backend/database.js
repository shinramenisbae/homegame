const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Defaults to the repo-local DB. Override with POKER_DB to run a second,
// fully isolated instance from the same checkout (same name the backup script
// already uses, so backups follow the override).
const dbPath = process.env.POKER_DB || path.join(__dirname, 'poker.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT,
      bankPlayerId TEXT,
      gameType TEXT NOT NULL DEFAULT 'in-person',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      name TEXT NOT NULL,
      paymentMethod TEXT,
      cashOutAmount REAL,
      cashOutDate TEXT,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    )
  `);
  // Loading sessions looks up players per session and buy-ins per player;
  // without these every lookup scans the whole table.
  db.run(`CREATE INDEX IF NOT EXISTS idx_players_session ON players(sessionId)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS buyIns (
      id TEXT PRIMARY KEY,
      playerId TEXT NOT NULL,
      amount REAL NOT NULL,
      timestamp TEXT NOT NULL,
      isRebuy INTEGER DEFAULT 0,
      method TEXT DEFAULT 'cash',
      FOREIGN KEY (playerId) REFERENCES players(id) ON DELETE CASCADE
    )
  `);
  // (playerId, timestamp) also serves the ORDER BY timestamp, so no sort step.
  db.run(`CREATE INDEX IF NOT EXISTS idx_buyins_player ON buyIns(playerId, timestamp)`);

  // alias_mappings: crowd-sourced mapping of online ledger aliases to canonical player names
  // (used by the Discord backfill flow — friends help match unknown aliases via the /aliases UI)
  db.run(`
    CREATE TABLE IF NOT EXISTS alias_mappings (
      alias TEXT PRIMARY KEY,
      realName TEXT,
      updatedAt TEXT NOT NULL
    )
  `);

  // hand_logs: one row per session that's had a PokerNow hand log uploaded.
  db.run(`
    CREATE TABLE IF NOT EXISTS hand_logs (
      sessionId TEXT PRIMARY KEY,
      rawLog TEXT NOT NULL,
      parsedAt TEXT NOT NULL,
      totalHands INTEGER NOT NULL,
      eligibleEvHands INTEGER NOT NULL,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    )
  `);

  // hand_evs: per-player per-hand actual vs expected for charts and leaderboards.
  // playerName stores the raw PokerNow nickname; canonical resolution happens
  // at query time via the alias_mappings table.
  db.run(`
    CREATE TABLE IF NOT EXISTS hand_evs (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      handNumber INTEGER NOT NULL,
      handIndex INTEGER NOT NULL,
      playerName TEXT NOT NULL,
      actualNet REAL NOT NULL,
      expectedNet REAL NOT NULL,
      isAllInEv INTEGER NOT NULL DEFAULT 0,
      equity REAL,
      gameType TEXT NOT NULL,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_hand_evs_session ON hand_evs(sessionId)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_hand_evs_player ON hand_evs(playerName)`);

  // player_session_stats: per-(session, canonical player) counters that feed
  // VPIP / PFR / AF on the player-style scatter chart. Computed from the same
  // hand log that produces hand_evs.
  db.run(`
    CREATE TABLE IF NOT EXISTS player_session_stats (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      playerName TEXT NOT NULL,
      handsDealt INTEGER NOT NULL DEFAULT 0,
      vpipHands INTEGER NOT NULL DEFAULT 0,
      pfrHands INTEGER NOT NULL DEFAULT 0,
      postflopBets INTEGER NOT NULL DEFAULT 0,
      postflopRaises INTEGER NOT NULL DEFAULT 0,
      postflopCalls INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_pss_session ON player_session_stats(sessionId)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_pss_player ON player_session_stats(playerName)`);

  // removed_canonicals: canonical player names that were merged into another.
  // The /aliases UI filters seed-derived canonicals through this so merged-away
  // names don't keep reappearing on every page load.
  db.run(`
    CREATE TABLE IF NOT EXISTS removed_canonicals (
      name TEXT PRIMARY KEY,
      mergedInto TEXT,
      removedAt TEXT NOT NULL
    )
  `);

  // bank_accounts: per-player bank details for the bot's Discord settlement
  // messages. Keyed by canonical player name (exact match, same as the bot's
  // lookup). Edited from the Manage Players page.
  db.run(`
    CREATE TABLE IF NOT EXISTS bank_accounts (
      name        TEXT PRIMARY KEY,
      displayName TEXT,
      account     TEXT,
      updatedAt   TEXT NOT NULL
    )
  `);

  // discord_links: maps a Discord user id to a canonical player name, so the
  // bot can resolve "/paid" (from a Discord user) to the right player's debt,
  // and @mention the right user in payment reminders. Populated by the bot's
  // /paid slash command (a user links themselves on first use).
  db.run(`
    CREATE TABLE IF NOT EXISTS discord_links (
      discordUserId TEXT PRIMARY KEY,
      playerName    TEXT NOT NULL,
      updatedAt     TEXT NOT NULL
    )
  `);

  // session_payments: tracks which losing players have paid their settlement
  // for a given session. Absence of a row = unpaid. Keyed by (sessionId,
  // playerName). Drives the daily 10am NZT unpaid-reminder.
  db.run(`
    CREATE TABLE IF NOT EXISTS session_payments (
      sessionId   TEXT NOT NULL,
      playerName  TEXT NOT NULL,
      paidAt      TEXT NOT NULL,
      paidBy      TEXT,
      PRIMARY KEY (sessionId, playerName),
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    )
  `);

  // Migration: add method column if it doesn't exist (for existing DBs)
  db.run(`ALTER TABLE buyIns ADD COLUMN method TEXT DEFAULT 'cash'`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: add gameType column if it doesn't exist (for existing DBs)
  db.run(`ALTER TABLE sessions ADD COLUMN gameType TEXT NOT NULL DEFAULT 'in-person'`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: add discordThreadId column for clean Discord linkage tracking
  // (was previously embedded in notes, which made session titles ugly).
  db.run(`ALTER TABLE sessions ADD COLUMN discordThreadId TEXT`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: settlement bookkeeping. settledAt records that the bank player
  // has been paid by every loser AND has paid the winners out — the second leg
  // of the money, which nothing else tracks. Deliberately separate from
  // `status`, which means the GAME finished (everyone cashed out); a session is
  // routinely completed for a week while the bank chases transfers.
  db.run(`ALTER TABLE sessions ADD COLUMN settledAt TEXT`, (err) => {
    // Ignore error if column already exists
  });
  db.run(`ALTER TABLE sessions ADD COLUMN settledBy TEXT`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: muted reminders. remindersMutedAt stops the daily payment
  // reminder for one session (a debt on hold for personal reasons) until it
  // is cleared with /unmute. remindersMutedBy records who did it.
  db.run(`ALTER TABLE sessions ADD COLUMN remindersMutedAt TEXT`, (err) => {
    // Ignore error if column already exists
  });
  db.run(`ALTER TABLE sessions ADD COLUMN remindersMutedBy TEXT`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: rebuy context. rebuyType is 'top-up' (added chips while still
  // stacked) or 'stacked' (lost the full stack and re-bought); stackedHand is
  // the optional hand they got stacked with (e.g. "AA", "KK vs 76s").
  db.run(`ALTER TABLE buyIns ADD COLUMN rebuyType TEXT`, (err) => {
    // Ignore error if column already exists
  });
  db.run(`ALTER TABLE buyIns ADD COLUMN stackedHand TEXT`, (err) => {
    // Ignore error if column already exists
  });

  // rake_entries: every movement of the rake pile — a session's rake, money
  // spent out of it, rake handed to someone else, an admin correction. Balances
  // are the sum of these rows and are never stored, so a wrong entry can be
  // found and reversed instead of having silently overwritten a total.
  //
  // Direction comes from the columns: toName is credited, fromName is debited.
  // A 'give' fills both and nets to zero across the pile.
  db.run(`
    CREATE TABLE IF NOT EXISTS rake_entries (
      id               TEXT PRIMARY KEY,
      kind             TEXT NOT NULL,     -- 'session' | 'spend' | 'give' | 'adjust'
      amount           REAL NOT NULL,     -- always positive
      fromName         TEXT,
      toName           TEXT,
      sessionId        TEXT,
      note             TEXT,
      createdAt        TEXT NOT NULL,
      createdBy        TEXT,
      discordMessageId TEXT,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    )
  `);
  // One rake row per session: correcting a typo edits that row rather than
  // crediting the holder twice.
  db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_rake_session ON rake_entries(sessionId) WHERE kind = 'session'`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_rake_created ON rake_entries(createdAt)`);

  // Migration: rake as money rather than a player called "Rake". rakeHolder is
  // a player NAME, not an id — whoever holds the cash need not have played that
  // night. NULL means the bank player, so the holder follows a banker change.
  db.run(`ALTER TABLE sessions ADD COLUMN rakeAmount REAL NOT NULL DEFAULT 0`, (err) => {
    // Ignore error if column already exists
  });
  db.run(`ALTER TABLE sessions ADD COLUMN rakeHolder TEXT`, (err) => {
    // Ignore error if column already exists
  });

  // bot_settings: Discord wiring the server owner sets with /setup, instead of
  // someone SSHing in to edit the bot's .env. Single row (one instance watches
  // one server); guildId records where /setup was run. Anything null here falls
  // back to the corresponding env var, so existing env-configured deployments
  // are unaffected until someone actually runs /setup.
  db.run(`
    CREATE TABLE IF NOT EXISTS bot_settings (
      id           INTEGER PRIMARY KEY CHECK (id = 1),
      guildId      TEXT,
      guildName    TEXT,
      channelId    TEXT,
      pokerRoleId  TEXT,
      hotRoleId    TEXT,
      coldRoleId   TEXT,
      reminderHour INTEGER,
      reminderTz   TEXT,
      chipDivisor  REAL,
      updatedAt    TEXT NOT NULL
    )
  `);

  // Migration: the credit limit — how much of a night's buy-ins a player may
  // owe the banker — and who collects anything over it straight away. See
  // credit-limit.js. Existing sessions take the $500 starting limit.
  db.run(`ALTER TABLE sessions ADD COLUMN creditLimit REAL NOT NULL DEFAULT 500`, (err) => {
    // Ignore error if column already exists
  });
  db.run(`ALTER TABLE sessions ADD COLUMN creditCollector TEXT`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: buy-in methods renamed. 'credit' is now what is owed to the
  // banker (was 'bank'); 'bank' is a transfer to the collector up front (was
  // 'prepaid'). Rewriting rows can only ever happen once, or a new 'bank' would
  // turn into a debt, so it is guarded by a marker written in the same
  // transaction.
  db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, appliedAt TEXT NOT NULL)`);
  const notYetRenamed = `NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'buyin-method-names')`;
  db.run('BEGIN IMMEDIATE');
  db.run(`UPDATE buyIns SET method = 'credit' WHERE method = 'bank' AND ${notYetRenamed}`);
  db.run(`UPDATE buyIns SET method = 'bank' WHERE method = 'prepaid' AND ${notYetRenamed}`);
  db.run(`INSERT OR IGNORE INTO schema_migrations (name, appliedAt) VALUES ('buyin-method-names', datetime('now'))`);
  db.run('COMMIT');

  // Migration: cash handed out by the banker, in $50s. cashPaid is what was
  // recorded for a player, null until someone saves it. cashInFifties marks a
  // session under that rule; older ones keep their proportional split until a
  // cash amount is saved for them.
  db.run(`ALTER TABLE players ADD COLUMN cashPaid REAL`, (err) => {
    // Ignore error if column already exists
  });
  db.run(`ALTER TABLE sessions ADD COLUMN cashInFifties INTEGER NOT NULL DEFAULT 0`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: the collector sends a winner their own bank buy-in straight
  // back, rather than collector to banker to winner. Sessions settled the old
  // way keep their numbers, so it is on only for sessions that say so: every
  // new one, and any switched on by hand.
  db.run(`ALTER TABLE sessions ADD COLUMN collectorRefunds INTEGER NOT NULL DEFAULT 0`, (err) => {
    // Ignore error if column already exists
  });

  // Migration: where the bot posts the donations pile. Unset means it records rake
  // but posts nothing, which is how a second group starts out.
  db.run(`ALTER TABLE bot_settings ADD COLUMN rakeChannelId TEXT`, (err) => {
    // Ignore error if column already exists
  });
});

module.exports = db;
