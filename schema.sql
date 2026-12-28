CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  guest_key TEXT UNIQUE,
  handle TEXT,
  password_hash TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  last_login TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS characters (
  user_id TEXT, char_id INTEGER, level INTEGER DEFAULT 1,
  xp INTEGER DEFAULT 0, evolved INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, char_id)
);
CREATE TABLE IF NOT EXISTS skilltrees (
  user_id TEXT, char_id TEXT, node_id TEXT,
  PRIMARY KEY (user_id, char_id, node_id)
);
CREATE TABLE IF NOT EXISTS cosmetics (
  user_id TEXT, item_id INTEGER, qty INTEGER DEFAULT 1,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS gacha_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT, gacha_id TEXT, result TEXT, ts TEXT
);
CREATE TABLE IF NOT EXISTS pity (
  user_id TEXT, type TEXT, count INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, type)
);
CREATE TABLE IF NOT EXISTS fights (
  id TEXT PRIMARY KEY, user_id TEXT, opponent TEXT,
  status TEXT, result INTEGER, ts TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS campaign (
  user_id TEXT, act INTEGER, progress INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, act)
);
CREATE TABLE IF NOT EXISTS achievements (
  user_id TEXT, ach_id TEXT, unlocked INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, ach_id)
);
