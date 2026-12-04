import { createWallet } from '../business/wallet.js';
import { logger } from '../helper/logger.js';
import { openWalletRepository } from '../services/wallet-repository.js';
import { createWalletController } from './wallet-controller.js';

const sessionLifetimeMs = 30 * 60 * 1000;
const maxSessions = 64;
const maxWrites = 100;

function reject(request, response, status, code, message) {
  request.resume();
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify({ error: { code, message } }));
}

export function createDemoSessions() {
  const sessions = new Map();

  function handle(request, response) {
    const ids = request.headersDistinct['x-wallet-demo-session'];
    const id = ids?.length === 1 ? ids[0] : undefined;
    if (!id || !/^[a-f0-9]{32}$/.test(id)) {
      return reject(request, response, 400, 'INVALID_DEMO_SESSION', 'A demo session is required.');
    }

    const now = Date.now();
    for (const [key, session] of sessions) {
      if (session.expiresAt <= now && session.active === 0) {
        session.repository.close();
        sessions.delete(key);
      }
    }

    const path = request.url.slice('/demo-wallet'.length);
    let session = sessions.get(id);
    if (!session) {
      if (request.method !== 'POST' || path !== '/accounts') {
        return reject(request, response, 409, 'DEMO_SESSION_EXPIRED', 'Create a new demo account to start again.');
      }
      if (sessions.size >= maxSessions) {
        return reject(request, response, 429, 'DEMO_BUSY', 'The demo is at capacity. Try again later.');
      }
      let repository;
      try {
        repository = openWalletRepository(':memory:');
      } catch (error) {
        logger.error('Could not open demo database.', { error });
        return reject(request, response, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
      }
      session = {
        repository,
        handle: createWalletController(createWallet(repository)),
        expiresAt: now + sessionLifetimeMs,
        active: 0,
        writes: 0,
      };
      sessions.set(id, session);
    }
    if (session.expiresAt <= now) {
      return reject(request, response, 409, 'DEMO_SESSION_EXPIRED', 'Create a new demo account to start again.');
    }
    if (request.method === 'POST' && ++session.writes > maxWrites) {
      return reject(request, response, 429, 'DEMO_SESSION_LIMIT', 'This demo session reached its write limit.');
    }

    request.url = path;
    session.active++;
    return session.handle(request, response).finally(() => { session.active--; });
  }

  return {
    handle,
    close() {
      for (const session of sessions.values()) session.repository.close();
      sessions.clear();
    },
  };
}
