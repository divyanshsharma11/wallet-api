import { DatabaseSync } from 'node:sqlite';

export function openDatabase(databasePath) {
  return new DatabaseSync(databasePath);
}
