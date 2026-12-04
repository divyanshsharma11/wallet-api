# Wallet API

With Node.js 24 or later, run `npm start`. No dependency installation is needed. The API listens on `http://127.0.0.1:3000` and creates `wallet.sqlite` in the working directory. Run `npm test` to exercise it with temporary databases. If PowerShell blocks `npm.ps1`, use `npm.cmd start` and `npm.cmd test`.

The [Hosted Demo](https://wallet-api-gilt.vercel.app/) is separate from the local setup.

| Request | Body | Success |
| --- | --- | --- |
| `POST /accounts` | Empty | `201` with the new account |
| `POST /accounts/1/deposits` | `{"amountPaise":500}` | `200` with the updated account |
| `POST /transfers` | `{"fromAccountId":1,"toAccountId":2,"amountPaise":200}` | `204` |
| `GET /accounts/1` | Empty | `200` with the current account |

Account responses contain `id` and `balancePaise`. Send amounts as positive, safe JSON integers in plain decimal notation. Invalid input returns `400`, missing accounts return `404`, and insufficient funds return `409`. Errors have an `error` object with a `code` and a `message`.

`PORT` and `WALLET_DB_PATH` override the defaults.

## Project structure

- `server.js` wires up the HTTP server and database.
- `controllers/` handles routes, request validation, and HTTP responses.
- `business/` applies balance and retry rules and decides what belongs in one transaction.
- `services/` contains SQLite-only work, including the schema, prepared statements, and transaction execution.
- `helper/` contains the database connection factory and logger.
- `test/` contains the HTTP integration tests.

The integration tests include competing transfers from one funded account. They check that the excess requests are refused and the total balance across both accounts stays the same.

## Safe retries

Send an optional `Idempotency-Key` header with a deposit or transfer. Reusing the key with the same operation, account IDs, and amount returns the original status and body. Reusing it with different valid input returns `422 REPEAT_KEY_CLASH`. Keys are shared across these routes, and successful keys persist in the database. Failed requests leave the key available.

## What I would change next

I would record deposits and transfers in an append-only audit trail in the same transaction as each balance update. That would let me reconcile a balance against the operations that produced it.

