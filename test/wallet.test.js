import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openDatabase } from '../helper/database.js';
import { logger } from '../helper/logger.js';
import { createWalletServer } from '../server.js';

async function openTestApi(t) {
  const directory = await mkdtemp(join(tmpdir(), 'wallet-test-'));
  const databasePath = join(directory, 'test.sqlite');
  let server;
  t.after(async () => {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    await rm(databasePath, { force: true });
    await rmdir(directory);
  });

  server = createWalletServer(databasePath);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, body, key) {
    const options = { method };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    if (key !== undefined) {
      options.headers = { ...options.headers, 'Idempotency-Key': key };
    }
    const response = await fetch(baseUrl + path, options);
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  }

  return { request, databasePath };
}

async function createAccount(request) {
  const response = await request('POST', '/accounts');
  assert.equal(response.status, 201);
  assert.equal(response.body.balancePaise, 0);
  return response.body.id;
}

async function assertBalance(request, id, balancePaise) {
  assert.deepEqual(await request('GET', `/accounts/${id}`), {
    status: 200,
    body: { id, balancePaise },
  });
}

async function fundedAccounts(t) {
  const { request, databasePath } = await openTestApi(t);
  const fromAccountId = await createAccount(request);
  const toAccountId = await createAccount(request);
  assert.deepEqual(await request('POST', `/accounts/${fromAccountId}/deposits`, { amountPaise: 500 }), {
    status: 200,
    body: { id: fromAccountId, balancePaise: 500 },
  });
  assert.equal((await request('POST', `/accounts/${toAccountId}/deposits`, { amountPaise: 100 })).status, 200);
  return { request, databasePath, fromAccountId, toAccountId };
}

test('a successful transfer debits and credits the exact amount', async (t) => {
  const { request, fromAccountId, toAccountId } = await fundedAccounts(t);
  const response = await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 200 });
  assert.deepEqual(response, { status: 204, body: null });
  await assertBalance(request, fromAccountId, 300);
  await assertBalance(request, toAccountId, 300);
});

test('an overdraft is refused and leaves both balances unchanged', async (t) => {
  const { request, fromAccountId, toAccountId } = await fundedAccounts(t);
  const response = await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 501 });
  assert.equal(response.status, 409);
  assert.deepEqual(response.body, {
    error: { code: 'INSUFFICIENT_FUNDS', message: 'The source account has insufficient funds.' },
  });
  await assertBalance(request, fromAccountId, 500);
  await assertBalance(request, toAccountId, 100);
});

test('a failed credit rolls back the debit and leaves both balances unchanged', async (t) => {
  const { request, databasePath, fromAccountId, toAccountId } = await fundedAccounts(t);
  const db = openDatabase(databasePath);
  try {
    // This transfer would leave both accounts at 300 paise. Only abort the credit
    // once the sender already has that balance inside the transaction.
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TRIGGER fail_credit_after_debit
      BEFORE UPDATE OF balance_paise ON accounts
      WHEN NEW.balance_paise > OLD.balance_paise
        AND EXISTS (
          SELECT 1 FROM accounts AS sender
          WHERE sender.id <> NEW.id AND sender.balance_paise = NEW.balance_paise
        )
      BEGIN
        SELECT RAISE(ABORT, 'Forced credit failure');
      END;
      COMMIT;
    `);
  } finally {
    db.close();
  }

  const logError = t.mock.method(logger, 'error', () => {});
  const response = await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 200 });
  assert.equal(logError.mock.callCount(), 1);
  assert.equal(logError.mock.calls[0].arguments[1].error.message, 'Forced credit failure');
  assert.deepEqual(response, {
    status: 500,
    body: { error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } },
  });
  await assertBalance(request, fromAccountId, 500);
  await assertBalance(request, toAccountId, 100);
});

test('concurrent transfers cannot overdraw the sender or change the total balance', async (t) => {
  const { request, fromAccountId, toAccountId } = await fundedAccounts(t);
  const totalBefore = 600;
  const transfers = await Promise.all(Array.from({ length: 12 }, () =>
    request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 120 }),
  ));

  const successful = transfers.filter(({ status }) => status === 204);
  const refused = transfers.filter(({ status }) => status !== 204);
  assert.equal(successful.length, 4);
  assert.equal(refused.length, 8);
  for (const response of refused) {
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'INSUFFICIENT_FUNDS');
  }

  const [from, to] = await Promise.all([
    request('GET', `/accounts/${fromAccountId}`),
    request('GET', `/accounts/${toAccountId}`),
  ]);
  assert.equal(from.status, 200);
  assert.equal(to.status, 200);
  assert.equal(from.body.balancePaise, 20);
  assert.equal(to.body.balancePaise, 580);
  assert.equal(from.body.balancePaise + to.body.balancePaise, totalBefore);
});

test('invalid deposit requests are rejected without changing the balance', async (t) => {
  const { request } = await openTestApi(t);
  const id = await createAccount(request);
  const path = `/accounts/${id}/deposits`;

  for (const body of [
    '{"amountPaise":',
    '{"amountPaise":1.0000000000000001}',
    { amountPaise: 0 },
    { amountPaise: -1 },
    { amountPaise: '500' },
    { amountPaise: Number.MAX_SAFE_INTEGER + 1 },
    { amountPaise: 500, extra: true },
    {},
  ]) {
    const response = await request('POST', path, body);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'INVALID_INPUT');
  }
  await assertBalance(request, id, 0);
});

test('a deposit key replays the original balance and rejects a different amount', async (t) => {
  const { request } = await openTestApi(t);
  const id = await createAccount(request);
  const path = `/accounts/${id}/deposits`;
  const key = 'deposit-1';

  const original = await request('POST', path, { amountPaise: 500 }, key);
  assert.deepEqual(original, { status: 200, body: { id, balancePaise: 500 } });
  assert.equal((await request('POST', path, { amountPaise: 100 })).status, 200);
  assert.deepEqual(await request('POST', path, { amountPaise: 500 }, key), original);
  const clash = await request('POST', path, { amountPaise: 501 }, key);
  assert.equal(clash.status, 422);
  assert.equal(clash.body.error.code, 'REPEAT_KEY_CLASH');
  await assertBalance(request, id, 600);
});

test('a transfer key replays 204 and rejects another transfer or deposit', async (t) => {
  const { request, fromAccountId, toAccountId } = await fundedAccounts(t);
  const key = 'transfer-1';
  const original = await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 200 }, key);
  assert.deepEqual(original, { status: 204, body: null });
  assert.deepEqual(
    await request('POST', '/transfers', { amountPaise: 200, toAccountId, fromAccountId }, key),
    original,
  );
  const clash = await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 201 }, key);
  assert.equal(clash.status, 422);
  assert.equal(clash.body.error.code, 'REPEAT_KEY_CLASH');

  const crossRouteClash = await request('POST', `/accounts/${fromAccountId}/deposits`, { amountPaise: 200 }, key);
  assert.equal(crossRouteClash.status, 422);
  assert.equal(crossRouteClash.body.error.code, 'REPEAT_KEY_CLASH');
  await assertBalance(request, fromAccountId, 300);
  await assertBalance(request, toAccountId, 300);
});

test('a refused transfer does not reserve its retry key', async (t) => {
  const { request, fromAccountId, toAccountId } = await fundedAccounts(t);
  const key = 'try-again';
  const result = await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 501 }, key);
  assert.equal(result.status, 409);
  assert.deepEqual(
    await request('POST', '/transfers', { fromAccountId, toAccountId, amountPaise: 500 }, key),
    { status: 204, body: null },
  );
  await assertBalance(request, fromAccountId, 0);
  await assertBalance(request, toAccountId, 600);
});
