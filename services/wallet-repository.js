import { openDatabase } from '../helper/database.js';

export function openWalletRepository(databasePath) {
  const db = openDatabase(databasePath);

  function write(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  try {
    write(() => db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY,
        balance_paise INTEGER NOT NULL DEFAULT 0
          CHECK (balance_paise BETWEEN 0 AND 9007199254740991)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS wallet_retries (
        key TEXT PRIMARY KEY,
        request_fingerprint TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        response_body TEXT
      ) STRICT;
    `));

    const insert = db.prepare('INSERT INTO accounts DEFAULT VALUES');
    const find = db.prepare('SELECT id, balance_paise AS balancePaise FROM accounts WHERE id = ?');
    const update = db.prepare('UPDATE accounts SET balance_paise = ? WHERE id = ?');
    const findRetry = db.prepare(`
      SELECT request_fingerprint AS fingerprint, status_code AS status, response_body AS body
      FROM wallet_retries WHERE key = ?
    `);
    const saveRetry = db.prepare(
      'INSERT INTO wallet_retries (key, request_fingerprint, status_code, response_body) VALUES (?, ?, ?, ?)',
    );

    return {
      write,
      insertAccount() {
        return insert.run().lastInsertRowid;
      },
      findAccount(id) {
        return find.get(id);
      },
      setBalance(id, balancePaise) {
        update.run(balancePaise, id);
      },
      findRetry(key) {
        return findRetry.get(key);
      },
      saveRetry(key, fingerprint, status, body) {
        saveRetry.run(key, fingerprint, status, body);
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
