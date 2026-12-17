import Database from "better-sqlite3";

export type Db = Database.Database;

export function createDb(file: string = ":memory:"): Db {
  const db = new Database(file);

  db.pragma("foreign_keys = ON");
  if (file !== ":memory:") db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id            TEXT PRIMARY KEY,
      owner_name    TEXT NOT NULL,
      balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id              TEXT PRIMARY KEY,
      type            TEXT NOT NULL CHECK (type IN ('DEPOSIT', 'TRANSFER')),
      from_account_id TEXT REFERENCES accounts(id),
      to_account_id   TEXT NOT NULL REFERENCES accounts(id),
      amount_cents    INTEGER NOT NULL CHECK (amount_cents > 0),
      idempotency_key TEXT UNIQUE,
      created_at      TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tx_from ON transactions(from_account_id);
    CREATE INDEX IF NOT EXISTS idx_tx_to   ON transactions(to_account_id);
  `);

  return db;
}
