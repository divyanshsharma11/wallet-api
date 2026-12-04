import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createWallet } from './business/wallet.js';
import { createDemoSessions } from './controllers/demo-sessions.js';
import { createWalletController } from './controllers/wallet-controller.js';
import { logger } from './helper/logger.js';
import { openWalletRepository } from './services/wallet-repository.js';

function digest(value) {
  return createHash('sha256').update(value).digest();
}

export function createWalletServer(databasePath = 'wallet.sqlite', { demoKey } = {}) {
  if (demoKey !== undefined && !/^[a-zA-Z0-9_-]{32,128}$/.test(demoKey)) {
    throw new Error('WALLET_DEMO_KEY must contain 32 to 128 letters, digits, underscores, or hyphens.');
  }
  const expected = demoKey === undefined ? undefined : digest(`Bearer ${demoKey}`);
  const repository = openWalletRepository(databasePath);
  const handleRequest = createWalletController(createWallet(repository));
  const demoSessions = expected ? createDemoSessions() : undefined;
  const server = createServer((request, response) => {
    if (expected) {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      const authorization = request.headersDistinct.authorization;
      if (authorization?.length !== 1 || !timingSafeEqual(digest(authorization[0]), expected)) {
        request.resume();
        response.writeHead(401, {
          'Content-Type': 'application/json; charset=utf-8',
          'WWW-Authenticate': 'Bearer',
        });
        return response.end(JSON.stringify({
          error: { code: 'DEMO_ACCESS_REQUIRED', message: 'Enter a valid demo access key.' },
        }));
      }
      if (request.url.startsWith('/demo-wallet/')) {
        return demoSessions.handle(request, response);
      }
    }
    return handleRequest(request, response);
  });
  server.once('close', () => {
    demoSessions?.close();
    repository.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.WALLET_HOST ?? '127.0.0.1';
  const demoKey = process.env.WALLET_DEMO_KEY;
  if (host !== '127.0.0.1' && !demoKey) {
    throw new Error('WALLET_DEMO_KEY is required when binding outside 127.0.0.1.');
  }
  const server = createWalletServer(process.env.WALLET_DB_PATH, { demoKey });
  server.listen(Number(process.env.PORT ?? 3000), host, () => {
    logger.info(`Wallet API listening at http://${host}:${server.address().port}`);
  });
}
