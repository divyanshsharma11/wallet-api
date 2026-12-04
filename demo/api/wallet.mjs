const maxBodyBytes = 8 * 1024;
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

export default {
  async fetch(request) {
    const path = new URL(request.url).searchParams.get('path') ?? '';
    const { method } = request;
    const supported = (method === 'GET' && accountPath.test(path))
      || (method === 'POST' && (path === '/accounts' || path === '/transfers' || depositPath.test(path)));
    if (!supported) return fail(404, 'NOT_FOUND', 'Route does not exist.');

    const authorization = request.headers.get('authorization');
    if (!authorization || !/^Bearer [a-zA-Z0-9_-]{32,128}$/.test(authorization)) {
      return fail(401, 'DEMO_ACCESS_REQUIRED', 'Enter a valid demo access key.');
    }

    const origin = process.env.WALLET_API_ORIGIN;
    if (!origin || !/^https:\/\/[a-z0-9-]+\.onrender\.com\/?$/i.test(origin)) {
      return fail(503, 'DEMO_NOT_CONFIGURED', 'The demo backend has not been configured.');
    }

    try {
      const body = method === 'POST' ? await readBody(request) : undefined;
      if (body === null) return fail(413, 'BODY_TOO_LARGE', 'Request body exceeds 8 KiB.');
      const headers = new Headers({ Authorization: authorization });
      const key = request.headers.get('idempotency-key');
      if (key) headers.set('Idempotency-Key', key);
      if (body?.length) headers.set('Content-Type', 'application/json');
      const upstream = await fetch(new URL(path, origin), {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(55000),
      });
      const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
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
