import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { createWalletServer } from '../server.js';
import { forwardWalletRequest } from './lib/wallet-proxy.mjs';

const assets = new Map();
for (const [pathname, file, contentType] of [
  ['/', 'index.html', 'text/html'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/styles.css', 'styles.css', 'text/css'],
]) {
  assets.set(pathname, { body: await readFile(new URL(`./public/${file}`, import.meta.url)), contentType });
}
const config = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
const staticHeaders = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]));

const secret = randomBytes(32).toString('hex');
const api = createWalletServer(':memory:', { demoKey: secret });
api.listen(0, '127.0.0.1');
await once(api, 'listening');
const origin = `http://127.0.0.1:${api.address().port}`;

const page = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://127.0.0.1:${page.address().port}`);
    if (url.pathname === '/api/wallet') {
      const requestBody = request.method === 'POST'
        ? { body: Readable.toWeb(request), duplex: 'half' }
        : {};
      const result = await forwardWalletRequest(new Request(url, {
        method: request.method, headers: request.headers, ...requestBody,
      }), { origin, secret });
      response.writeHead(result.status, Object.fromEntries(result.headers));
      return response.end(Buffer.from(await result.arrayBuffer()));
    }
    const asset = assets.get(url.pathname);
    if (!asset || !['GET', 'HEAD'].includes(request.method)) return response.writeHead(404).end();
    response.writeHead(200, {
      ...staticHeaders,
      'Cache-Control': 'no-store',
      'Content-Type': `${asset.contentType}; charset=utf-8`,
    });
    return response.end(asset.body);
  } catch (error) {
    console.error('Local wallet demo request failed.', error.message);
    if (!response.headersSent) response.writeHead(500);
    return response.end();
  }
});

page.once('close', () => api.close());
const port = Number(process.env.DEMO_PORT ?? 4173);
try {
  page.listen(port, '127.0.0.1');
  await once(page, 'listening');
} catch (error) {
  api.close();
  throw error;
}
console.log(`Wallet demo: http://127.0.0.1:${page.address().port}/`);
