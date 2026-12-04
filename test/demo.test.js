import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import proxy from '../demo/api/wallet.mjs';
import { createWalletServer } from '../server.js';

test('the public demo needs no visitor key and isolates wallets by browser session', async (t) => {
  const demoKey = randomBytes(32).toString('hex');
  const server = createWalletServer(':memory:', { demoKey });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');

  const backend = `http://127.0.0.1:${server.address().port}`;
  const frontend = 'https://demo.example';
  const render = 'https://wallet-test.onrender.com';
  const fetchBackend = globalThis.fetch;
  const original = { WALLET_API_ORIGIN: process.env.WALLET_API_ORIGIN, WALLET_DEMO_KEY: process.env.WALLET_DEMO_KEY };
  process.env.WALLET_API_ORIGIN = render;
  process.env.WALLET_DEMO_KEY = demoKey;
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url.origin, render);
    assert.ok(url.pathname.startsWith('/demo-wallet/'));
    return fetchBackend(backend + url.pathname, options);
  });

  function request(path, { method = 'GET', cookie, body, origin = frontend, key } = {}) {
    const url = new URL('/api/wallet', frontend);
    url.searchParams.set('path', path);
    const headers = { Origin: origin };
    if (cookie) headers.Cookie = cookie;
    if (key) headers['Idempotency-Key'] = key;
    return proxy.fetch(new Request(url, { method, headers, body: JSON.stringify(body) }));
  }

  async function create(cookie) {
    const response = await request('/accounts', { method: 'POST', cookie });
    assert.equal(response.status, 201);
    return { body: await response.json(), session: response.headers.get('set-cookie') };
  }

  const direct = await fetchBackend(backend + '/demo-wallet/accounts', { method: 'POST' });
  assert.equal(direct.status, 401);
  await direct.text();
  const crossOrigin = await request('/accounts', { method: 'POST', origin: 'https://other.example' });
  assert.equal(crossOrigin.status, 403);

  const first = await create();
  assert.deepEqual(first.body, { id: 1, balancePaise: 0 });
  assert.match(first.session, /^__Host-wallet_session=/);
  assert.match(first.session, /; HttpOnly; Secure; SameSite=Strict$/);
  const cookie = first.session.split(';', 1)[0];
  assert.deepEqual((await create(cookie)).body, { id: 2, balancePaise: 0 });

  const deposit = await request('/accounts/1/deposits', { method: 'POST', cookie, body: { amountPaise: 500 } });
  assert.equal(deposit.status, 200);
  assert.deepEqual(await deposit.json(), { id: 1, balancePaise: 500 });
  const transfer = { method: 'POST', cookie, body: { fromAccountId: 1, toAccountId: 2, amountPaise: 200 }, key: 'move' };
  assert.equal((await request('/transfers', transfer)).status, 204);
  assert.equal((await request('/transfers', transfer)).status, 204);

  const second = await create();
  assert.deepEqual(second.body, { id: 1, balancePaise: 0 });
  const secondCookie = second.session.split(';', 1)[0];
  assert.notEqual(secondCookie, cookie);
  assert.deepEqual(await (await request('/accounts/1', { cookie: secondCookie })).json(), { id: 1, balancePaise: 0 });
  assert.equal((await request('/accounts/2', { cookie: secondCookie })).status, 404);
  const forged = cookie.slice(0, -1) + (cookie.endsWith('a') ? 'b' : 'a');
  assert.equal((await request('/accounts/1', { cookie: forged })).status, 409);
  assert.deepEqual(await (await request('/accounts/1', { cookie })).json(), { id: 1, balancePaise: 300 });
  assert.deepEqual(await (await request('/accounts/2', { cookie })).json(), { id: 2, balancePaise: 200 });
});
