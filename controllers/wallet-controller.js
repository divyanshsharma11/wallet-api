import { WalletError } from '../business/wallet.js';
import { logger } from '../helper/logger.js';

const integerToken = /^[1-9][0-9]*$/;
const maxBodyBytes = 8 * 1024;
const errorStatuses = new Map([
  ['INVALID_INPUT', 400],
  ['BALANCE_LIMIT_EXCEEDED', 400],
  ['ACCOUNT_NOT_FOUND', 404],
  ['NOT_FOUND', 404],
  ['INSUFFICIENT_FUNDS', 409],
  ['REPEAT_KEY_CLASH', 422],
]);

function invalidInput(message) {
  return new WalletError('INVALID_INPUT', message);
}

function requireAccountId(segment) {
  const id = Number(segment);
  if (!integerToken.test(segment) || !Number.isSafeInteger(id)) {
    throw invalidInput('Account ID must be a positive safe integer.');
  }
  return id;
}

function readIdempotencyKey(request) {
  const values = request.headersDistinct['idempotency-key'];
  if (values === undefined) return undefined;
  if (values.length !== 1 || !values[0].trim()) {
    throw invalidInput('Supply one non-empty Idempotency-Key.');
  }
  return values[0];
}

async function readBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBodyBytes) {
      request.resume();
      throw invalidInput('Request body exceeds 8 KiB.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length).toString('utf8');
}

async function readIntegers(request, fields) {
  const rawBody = await readBody(request);
  let body;
  try {
    body = JSON.parse(rawBody, (field, value, context) => {
      if (fields.includes(field) && typeof value === 'number' && !integerToken.test(context.source)) {
        throw invalidInput(`${field} must be written as a positive decimal integer.`);
      }
      return value;
    });
  } catch (error) {
    if (error instanceof WalletError) throw error;
    throw invalidInput('Request body must be valid JSON.');
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== fields.length) {
    throw invalidInput(`Expected a JSON object with ${fields.join(', ')}.`);
  }
  for (const field of fields) {
    if (!Number.isSafeInteger(body[field]) || body[field] <= 0) {
      throw invalidInput(`${field} must be a positive safe integer.`);
    }
  }
  return body;
}

function send(response, status, body) {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export function createWalletController(wallet) {
  return async function handleRequest(request, response) {
    try {
      const path = request.url.split('?', 1)[0];
      const deposit = /^\/accounts\/([^/]+)\/deposits$/.exec(path);
      const account = /^\/accounts\/([^/]+)$/.exec(path);

      if (request.method === 'POST' && path === '/accounts') {
        if (await readBody(request)) throw invalidInput('Account creation expects an empty body.');
        return send(response, 201, wallet.createAccount());
      }
      if (request.method === 'POST' && deposit) {
        const id = requireAccountId(deposit[1]);
        const { amountPaise } = await readIntegers(request, ['amountPaise']);
        const result = wallet.deposit(id, amountPaise, {
          key: readIdempotencyKey(request),
          successStatus: 200,
        });
        return send(response, result.status, result.body);
      }
      if (request.method === 'POST' && path === '/transfers') {
        const { fromAccountId, toAccountId, amountPaise } =
          await readIntegers(request, ['fromAccountId', 'toAccountId', 'amountPaise']);
        const result = wallet.transfer(fromAccountId, toAccountId, amountPaise, {
          key: readIdempotencyKey(request),
          successStatus: 204,
        });
        return send(response, result.status, result.body);
      }
      if (request.method === 'GET' && account) {
        return send(response, 200, wallet.getAccount(requireAccountId(account[1])));
      }
      throw new WalletError('NOT_FOUND', 'Route does not exist.');
    } catch (error) {
      const status = error instanceof WalletError ? errorStatuses.get(error.code) : undefined;
      if (status !== undefined) {
        return send(response, status, { error: { code: error.code, message: error.message } });
      }
      logger.error('Wallet request failed.', { method: request.method, error });
      return send(response, 500, {
        error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
      });
    }
  };
}
