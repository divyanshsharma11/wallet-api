# Wallet API

## Run locally

Use Node.js 24 or later. No dependency installation or environment variables are needed for the local commands.

| Command | What it runs |
| --- | --- |
| `npm start` | The assignment API at `http://127.0.0.1:3000`, backed by `wallet.sqlite`. |
| `npm run demo` | The frontend and a temporary test API at `http://127.0.0.1:4173`. No sign-in or key is needed. |
| `npm test` | Integration tests using temporary databases. |

If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`. The UI keeps demo accounts for up to 30 minutes and resets them when its server stops. The regular API keeps its SQLite data across restarts.

The [hosted demo](https://wallet-api-gilt.vercel.app/) is also available. If you want to deploy your own copy, see the [Vercel and Render settings](demo/README.md).

## API

Create two accounts with `POST /accounts` and use the IDs the API returns. The examples below use `1` and `2`.

| Request | Body | Success |
| --- | --- | --- |
| `POST /accounts` | Empty | `201` with the new account |
| `POST /accounts/1/deposits` | `{"amountPaise":500}` | `200` with the updated account |
| `POST /transfers` | `{"fromAccountId":1,"toAccountId":2,"amountPaise":200}` | `204` |
| `GET /accounts/1` | Empty | `200` with the current account |

Account responses contain `id` and `balancePaise`. Send amounts as positive, safe JSON integers in plain decimal notation. Invalid input returns `400`, missing accounts return `404`, and insufficient funds return `409`. Errors have an `error` object with a `code` and a `message`.

`PORT` and `WALLET_DB_PATH` override the API defaults. Use `DEMO_PORT` to change the local UI port.

## Project structure

- `server.js` wires up the HTTP server and database.
- `controllers/` handles routes, request validation, and HTTP responses.
- `business/` applies balance and retry rules and decides what belongs in one transaction.
- `services/` contains SQLite-only work, including the schema, prepared statements, and transaction execution.
- `helper/` contains the database connection factory and logger.
- `test/` contains the HTTP integration tests.

The integration tests include competing transfers from one funded account. They check that the excess requests are refused and the total balance across both accounts stays the same.

A rollback test uses a temporary SQLite database to force the recipient's balance update to fail after the sender is debited. It verifies that both balances return to their original values.

## Safe retries

Send an optional `Idempotency-Key` header with a deposit or transfer. Reusing the key with the same operation, account IDs, and amount returns the original status and body. Reusing it with different valid input returns `422 REPEAT_KEY_CLASH`. Keys are shared across these routes, and successful keys persist in the database. Failed requests leave the key available.

## What I would change next

I would record deposits and transfers in an append-only audit trail in the same transaction as each balance update. That would let me reconcile a balance against the operations that produced it.

