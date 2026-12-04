import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const maxBodyBytes = 8 * 1024;
const sessionLifetime = 30 * 60;
const sessionCookie = '__Host-wallet_session';
const accountPath = /^\/accounts\/[1-9][0-9]{0,15}$/;
const depositPath = /^\/accounts\/[1-9][0-9]{0,15}\/deposits$/;

function fail(status, code, message) {
  return Response.json({ error: { code, message } }, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function readBody(request) {
  if (!request.body) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxBodyBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function sign(session, secret) {
  return createHmac('sha256', secret).update(`wallet-demo:${session}`).digest('base64url');
}

function currentSession(request, secret) {
  const cookies = (request.headers.get('cookie') ?? '').split(';');
  const entry = cookies.map((value) => value.trim()).find((value) => value.startsWith(`${sessionCookie}=`));
  const token = entry?.slice(sessionCookie.length + 1);
  const parts = /^([a-f0-9]{32})\.(\d{10})\.([a-zA-Z0-9_-]{43})$/.exec(token ?? '');
  if (!parts) return undefined;
  const [, id, expiresAt, signature] = parts;
  const now = Math.floor(Date.now() / 1000);
  if (Number(expiresAt) <= now || Number(expiresAt) > now + sessionLifetime) return undefined;
  const expected = sign(`${id}.${expiresAt}`, secret);
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? id : undefined;
}

function newSession(secret) {
  const id = randomBytes(16).toString('hex');
  const expiresAt = Math.floor(Date.now() / 1000) + sessionLifetime;
  const value = `${id}.${expiresAt}`;
  return {
    id,
    cookie: `${sessionCookie}=${value}.${sign(value, secret)}; Path=/; Max-Age=${sessionLifetime}; HttpOnly; Secure; SameSite=Strict`,
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.searchParams.get('path') ?? '';
    const { method } = request;
    const supported = (method === 'GET' && accountPath.test(path))
      || (method === 'POST' && (path === '/accounts' || path === '/transfers' || depositPath.test(path)));
    if (!supported) return fail(404, 'NOT_FOUND', 'Route does not exist.');

    if (method === 'POST' && request.headers.get('origin') !== url.origin) {
      return fail(403, 'DEMO_ORIGIN_MISMATCH', 'Submit this request from the wallet demo page.');
    }

    const origin = process.env.WALLET_API_ORIGIN;
    const secret = process.env.WALLET_DEMO_KEY;
    if (!origin || !/^https:\/\/[a-z0-9-]+\.onrender\.com\/?$/i.test(origin)
        || !secret || !/^[a-zA-Z0-9_-]{32,128}$/.test(secret)) {
      return fail(503, 'DEMO_NOT_CONFIGURED', 'The demo backend has not been configured.');
    }

    let session = currentSession(request, secret);
    let cookie;
    if (!session) {
      if (method !== 'POST' || path !== '/accounts') {
        return fail(409, 'DEMO_SESSION_REQUIRED', 'Create a demo account first.');
      }
      ({ id: session, cookie } = newSession(secret));
    }

    try {
      const body = method === 'POST' ? await readBody(request) : undefined;
      if (body === null) return fail(413, 'BODY_TOO_LARGE', 'Request body exceeds 8 KiB.');
      const headers = new Headers({
        Authorization: `Bearer ${secret}`,
        'X-Wallet-Demo-Session': session,
      });
      const key = request.headers.get('idempotency-key');
      if (key) headers.set('Idempotency-Key', key);
      if (body?.length) headers.set('Content-Type', 'application/json');
      const upstream = await fetch(new URL(`/demo-wallet${path}`, origin), {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(55000),
      });
      if (upstream.status === 401) {
        await upstream.body?.cancel();
        return fail(503, 'DEMO_NOT_CONFIGURED', 'The demo backend has not been configured.');
      }
      const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
      if (cookie && upstream.status === 201) responseHeaders.set('Set-Cookie', cookie);
      const contentType = upstream.headers.get('content-type');
      if (contentType?.includes('application/json')) {
        responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
      } else if (upstream.status !== 204) {
        if (upstream.body) await upstream.body.cancel();
        return fail(502, 'BACKEND_UNAVAILABLE', 'The wallet backend is unavailable or waking up.');
      }
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    } catch {
      return fail(502, 'BACKEND_UNAVAILABLE', 'The wallet backend is unavailable or waking up.');
    }
  },
};
